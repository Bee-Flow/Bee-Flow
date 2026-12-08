/**
 * The server's key pairs for the transport seal: the current one, which GET /auth/pq/key hands
 * out, and the one before it, still accepted for a short while after a rotation so a client that
 * sealed to it just before is not refused.
 *
 * One keyring per installation, a secret in the config store (`pq_seal_keyring`, sealed there
 * under a key derived from MASTER_ENCRYPTION_KEY like every other secret). It is made the first
 * time a key is asked for; when two replicas make one at the same moment the one stored first
 * wins and both use it.
 *
 *   PQ_SEAL_KEY_ROTATE_DAYS (30)        the current key is replaced when it is older; 0: never
 *   PQ_SEAL_PREVIOUS_GRACE_HOURS (48)   how long the replaced key still opens requests; 0: not at all
 *
 * Rotation happens when a key is asked for and the current one turns out to be too old; there
 * is no timer. It runs under the config store's per-key lock and decides again inside it, so
 * replicas that notice at the same moment rotate once. A stored keyring that no longer opens (a
 * changed master key) is replaced the same way: clients fetch the new public key on their next
 * 409.
 *
 * The parsed keyring stays in memory for a minute; after a rotation elsewhere a replica follows
 * within that minute, and the grace of the previous key covers the gap.
 */

import { createRequire } from 'node:module';
import { PQ_SEAL_ALG, PQ_SEAL_LENGTHS, b64uDecode, b64uEncode, generateKeyPair, kidOf } from '../../shared/pqSeal/index.mjs';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

export const KEYRING_SECRET = 'pq_seal_keyring';
const CACHE_MS = 60_000;
const RECHECK_MS = 5_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** What the keyring needs of stores/configStore.js. */
export interface KeyringStore {
    getSecretFresh: (key: string) => Promise<string | null>;
    setSecretIfAbsent: (key: string, value: string) => Promise<string | null>;
    mutateConfig: (key: string, mutator: (current: unknown) => unknown) => Promise<unknown>;
    encryptValue: (plaintext: string) => string;
    decryptValue: (stored: unknown) => string | null;
}

interface StoredKey { kid: string; pk: string; sk: string }
interface StoredKeyring {
    current: StoredKey & { createdAt: string };
    previous: (StoredKey & { retiredAt: string }) | null;
}

interface Pair { kid: string; publicKey: Uint8Array; secretKey: Uint8Array }
interface Keyring {
    current: Pair & { createdAt: number };
    previous: (Pair & { retiredAt: number }) | null;
}

/** What GET /auth/pq/key answers. */
export interface PublicKeyInfo {
    v: 1;
    alg: typeof PQ_SEAL_ALG;
    kid: string;
    publicKey: string;
    previousKid: string | null;
}

let store: KeyringStore | null = null;
let clock: () => number = Date.now;
let cached: { ring: Keyring; loadedAt: number } | null = null;
let loading: Promise<Keyring> | null = null;

const secrets = (): KeyringStore => (store ??= nodeRequire('../../stores/configStore.js') as KeyringStore);

/** Days after which the current key is replaced; 0 means it never is. */
export const rotateDays = (): number => envInt('PQ_SEAL_KEY_ROTATE_DAYS', 30, { min: 0 });
/** Hours the replaced key still opens requests; 0 means none. */
export const previousGraceHours = (): number => envInt('PQ_SEAL_PREVIOUS_GRACE_HOURS', 48, { min: 0 });

function readPair(value: unknown): Pair | null {
    if (!value || typeof value !== 'object') return null;
    const { kid, pk, sk } = value as Partial<StoredKey>;
    const publicKey = b64uDecode(pk);
    const secretKey = b64uDecode(sk);
    if (typeof kid !== 'string' || !publicKey || !secretKey) return null;
    if (publicKey.length !== PQ_SEAL_LENGTHS.publicKey || secretKey.length !== PQ_SEAL_LENGTHS.secretKey) return null;
    return kidOf(publicKey) === kid ? { kid, publicKey, secretKey } : null;
}

/** The keyring in a stored text, or null when it is absent or not a keyring. */
function parseKeyring(text: string | null): Keyring | null {
    if (!text) return null;
    let stored: Partial<StoredKeyring>;
    try {
        stored = JSON.parse(text) as Partial<StoredKeyring>;
    } catch {
        return null;
    }
    const current = readPair(stored?.current);
    const createdAt = Date.parse(String(stored?.current?.createdAt));
    if (!current || !Number.isFinite(createdAt)) return null;
    const before = readPair(stored.previous);
    const retiredAt = Date.parse(String(stored.previous?.retiredAt));
    return {
        current: { ...current, createdAt },
        previous: before && Number.isFinite(retiredAt) ? { ...before, retiredAt } : null,
    };
}

const storedPair = (pair: Pair): StoredKey => ({ kid: pair.kid, pk: b64uEncode(pair.publicKey), sk: b64uEncode(pair.secretKey) });

function serialise(ring: Keyring): string {
    const stored: StoredKeyring = {
        current: { ...storedPair(ring.current), createdAt: new Date(ring.current.createdAt).toISOString() },
        previous: ring.previous ? { ...storedPair(ring.previous), retiredAt: new Date(ring.previous.retiredAt).toISOString() } : null,
    };
    return JSON.stringify(stored);
}

function isStale(ring: Keyring, now: number): boolean {
    const days = rotateDays();
    return days > 0 && now - ring.current.createdAt >= days * DAY_MS;
}

/** The keyring after `seen`: a new current key, and the old current one as the previous. */
function successor(seen: Keyring | null, fresh: Pair, now: number): Keyring {
    return {
        current: { ...fresh, createdAt: now },
        previous: seen ? { kid: seen.current.kid, publicKey: seen.current.publicKey, secretKey: seen.current.secretKey, retiredAt: now } : null,
    };
}

async function loadKeyring(): Promise<Keyring> {
    const s = secrets();
    const now = clock();
    let ring = parseKeyring(await s.getSecretFresh(KEYRING_SECRET));
    if (!ring) {
        // First use: whoever stores first wins, and everyone reads that one back.
        ring = parseKeyring(await s.setSecretIfAbsent(KEYRING_SECRET, serialise(successor(null, generateKeyPair(), now))));
    }
    if (!ring || isStale(ring, now)) {
        // Made outside the lock (key generation is the slow part); used only when the stored
        // keyring is still the stale or unreadable one once the lock is held.
        const fresh = generateKeyPair();
        await s.mutateConfig(KEYRING_SECRET, (stored) => {
            const seen = parseKeyring(stored === null || stored === undefined ? null : s.decryptValue(stored));
            if (seen && !isStale(seen, now)) return stored;
            return s.encryptValue(serialise(successor(seen, fresh, now)));
        });
        ring = parseKeyring(await s.getSecretFresh(KEYRING_SECRET));
    }
    if (!ring) throw new Error('the transport seal keyring could not be stored or read');
    return ring;
}

function keyring(): Promise<Keyring> {
    const now = clock();
    if (cached && now - cached.loadedAt < CACHE_MS && !isStale(cached.ring, now)) return Promise.resolve(cached.ring);
    loading ??= loadKeyring()
        .then((ring) => {
            cached = { ring, loadedAt: clock() };
            return ring;
        })
        .finally(() => { loading = null; });
    return loading;
}

function previousInGrace(ring: Keyring, now: number): (Pair & { retiredAt: number }) | null {
    const hours = previousGraceHours();
    return ring.previous && hours > 0 && now - ring.previous.retiredAt < hours * HOUR_MS ? ring.previous : null;
}

/** The public half of the current key, as the key endpoint answers it. */
export async function publicKeyInfo(): Promise<PublicKeyInfo> {
    const ring = await keyring();
    return {
        v: 1,
        alg: PQ_SEAL_ALG,
        kid: ring.current.kid,
        publicKey: b64uEncode(ring.current.publicKey),
        previousKid: previousInGrace(ring, clock())?.kid ?? null,
    };
}

/**
 * The secret key a request was sealed to: the current one, or the previous one while its grace
 * lasts; null for any other key id. A copy: the caller may wipe it.
 */
export async function secretKeyFor(kid: string): Promise<Uint8Array | null> {
    let ring = await keyring();
    const unknown = kid !== ring.current.kid && previousInGrace(ring, clock())?.kid !== kid;
    if (unknown && cached && clock() - cached.loadedAt >= RECHECK_MS) {
        // Another replica may have rotated within the last minute: look once more before refusing
        // (at most every few seconds, so unknown key ids cannot make this a read per request).
        cached = null;
        ring = await keyring();
    }
    if (kid === ring.current.kid) return ring.current.secretKey.slice();
    const before = previousInGrace(ring, clock());
    return before?.kid === kid ? before.secretKey.slice() : null;
}

/** Tests: another store and clock, and nothing remembered. */
export function __resetForTests(next: { store?: KeyringStore | null; clock?: (() => number) | null } = {}): void {
    store = next.store ?? null;
    clock = next.clock ?? Date.now;
    cached = null;
    loading = null;
}
