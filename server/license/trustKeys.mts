/**
 * The keys a licence, a module grant and a module package are verified against.
 *
 * PINNED KEYS (pinnedKeys.mts). On a release image (pinnedOnly(): the image's marker, or
 * NODE_ENV=production) the trust keys are the files in `license/trust/` and nothing else: they
 * are built into the image. A key given by a setting counts outside a release image only.
 *
 * THE KEY SET. With LICENSE_JWKS_URL set, the licence server's signed key set is read from
 * `jwks.sig` next to it: a bf-pqs-v1 token (RS256 outside, ML-DSA-87 inside) whose payload holds
 * both published key sets. It counts only when BOTH signatures verify against pinned keys, so a
 * key reaches this server through the licence server or not at all. The last accepted token is
 * kept in the config store and verified again before it is used; keys remembered from a key set
 * without a signature are dropped on a release image.
 *
 * Outside a release image an unsigned key set (`jwks.json`, `jwks-pq.json`) is still read when no
 * signed one verifies, so a development stack works against a local licence server.
 */

import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { createRequire } from 'node:module';
import { envInt } from '../utils/envNumber.mts';
import { checkPqs, pqKid, PQ_ALG, PQ_KEY_TYPE } from './pqs.mts';
import { isReleaseImage, isRsa, pinnedKeys, pinnedOnly, __resetPinnedForTests } from './pinnedKeys.mts';
import type { TrustKey } from './pinnedKeys.mts';

export { rsaKid, kidForPem, trustFileName, pinnedKeys, pinnedOnly, isReleaseImage, modulePublicKeyOverride, loadPublicKey, __setRsaKeyForTests, __setPqKeysForTests } from './pinnedKeys.mts';
export type { KeySource, TrustKey } from './pinnedKeys.mts';

const nodeRequire = createRequire(import.meta.url);

interface LogPort { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void }
interface ConfigPort {
    getConfig: (key: string) => Promise<unknown>;
    setConfig: (key: string, value: unknown) => Promise<unknown>;
    deleteConfig: (key: string) => Promise<unknown>;
}
const log = (): LogPort => nodeRequire('../telemetry/log.js') as LogPort;
const configStore = (): ConfigPort => nodeRequire('../stores/configStore.js') as ConfigPort;
const bestEffort = (where: string, err: unknown): void => {
    (nodeRequire('../utils/bestEffort.js') as { bestEffort: (where: string, err: unknown) => void }).bestEffort(where, err);
};

export const KEY_SET_ISSUER = 'license.beeflow.nl/keys';
export const KEY_SET_TOKEN_USE = 'key_set';
export const SIGNED_KEY_SET_CONFIG_KEY = 'beeflow_hub_signed_key_set';
/** Keys remembered from an unsigned key set: development only. */
export const KNOWN_KEYS_CONFIG_KEY = 'beeflow_hub_known_signing_keys';
const KNOWN_KEYS_MAX = 16;
const KNOWN_KEYS_STALE_MS = 90 * 24 * 60 * 60 * 1000;

/** `issuedAt`: the `iat` of the signed token a set came out of, in seconds (0: no signed token). */
interface KeySet { rsa: Map<string, KeyObject>; pq: Map<string, KeyObject>; revoked: Set<string>; issuedAt: number }
type KnownKey = { pem: string; firstSeenAt?: string; lastUsedAt?: string };

const emptySet = (): KeySet => ({ rsa: new Map(), pq: new Map(), revoked: new Set(), issuedAt: 0 });

let warnedUnsigned = false;
let live: { fetchedAt: number; set: KeySet; signed: boolean } = { fetchedAt: 0, set: emptySet(), signed: false };
let stored: KeySet | null = null;
let storedLoaded = false;
let refreshing: Promise<void> | null = null;

// ── The key set ─────────────────────────────────────────────────────────────

function jwksUrl(): string | null {
    const url = (process.env.LICENSE_JWKS_URL ?? '').trim();
    if (!url) return null;
    // The key set travels over TLS only on a release image (verify.js refuses to load otherwise).
    if (pinnedOnly() && !url.toLowerCase().startsWith('https://')) return null;
    return url;
}

function siblingUrl(base: string, name: string): string | null {
    try {
        return new URL(name, base).href;
    } catch {
        return null;
    }
}

function verifyRs256(signingInput: string, signature: string, key: KeyObject): boolean {
    try {
        return crypto.verify('RSA-SHA256', Buffer.from(signingInput), { key, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64url'));
    } catch {
        return false;
    }
}

const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : []);
const objectOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** The RS256 keys of a published JWKS document, by kid. A key without a kid is not taken. */
function rsaKeysOf(doc: unknown, into: KeySet): void {
    const body = objectOf(doc);
    for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
        const kid = objectOf(jwk).kid;
        if (typeof kid !== 'string' || !kid) continue;
        try {
            const key = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
            if (isRsa(key)) into.rsa.set(kid, key);
        } catch (err) {
            log().warn('[License Verify] could not import JWK', kid, (err as Error).message);
        }
    }
    for (const kid of stringsOf(body.revoked_kids)) into.revoked.add(kid);
}

/** The ML-DSA-87 keys of a published PQ key set. A key whose kid is not its own is not taken. */
function pqKeysOf(doc: unknown, into: KeySet): void {
    const body = objectOf(doc);
    for (const entry of Array.isArray(body.keys) ? body.keys : []) {
        const { kid, alg, spki_pem: pem } = objectOf(entry);
        if (typeof kid !== 'string' || alg !== PQ_ALG || typeof pem !== 'string') continue;
        try {
            const key = crypto.createPublicKey(pem);
            if (String(key.asymmetricKeyType) === PQ_KEY_TYPE && pqKid(key) === kid) into.pq.set(kid, key);
        } catch (err) {
            log().warn('[License Verify] could not import the post-quantum key', kid, (err as Error).message);
        }
    }
    for (const kid of stringsOf(body.revoked_kids)) into.revoked.add(kid);
}

/**
 * Read a signed key set: a bf-pqs-v1 token whose RS256 signature and whose ML-DSA-87 signature
 * both verify against a pinned key. Anything else gives null.
 */
export async function readSignedKeySet(token: unknown): Promise<KeySet | null> {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    let header: Record<string, unknown>;
    let payload: Record<string, unknown>;
    try {
        header = objectOf(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')));
        payload = objectOf(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
    } catch {
        return null;
    }
    if (header.alg !== 'RS256') return null;
    if (payload.iss !== KEY_SET_ISSUER || payload.token_use !== KEY_SET_TOKEN_USE) return null;

    const pinned = pinnedKeys();
    const named = pinned.rsa.filter((k) => k.kid === header.kid);
    const rsaOk = (named.length > 0 ? named : pinned.rsa).some((k) => verifyRs256(`${parts[0]}.${parts[1]}`, parts[2], k.key));
    if (!rsaOk) return null;
    const pq = await checkPqs(parts[0], payload, (kid) => pinned.pq.find((k) => k.kid === kid)?.key ?? null);
    if (pq.status !== 'valid') return null;

    const set = emptySet();
    set.issuedAt = typeof payload.iat === 'number' ? payload.iat : 0;
    rsaKeysOf(payload.jwks, set);
    pqKeysOf(payload.jwks_pq, set);
    return set;
}

/** One GET of a JSON document under the key-set time-out; null on any failure. */
async function getJson(url: string | null, what: string): Promise<unknown> {
    if (!url) return null;
    const timeoutMs = envInt('LICENSE_JWKS_TIMEOUT_MS', 5000, { min: 1 });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json() as unknown;
    } catch (err) {
        const reason = (err as Error).name === 'AbortError' ? `timeout_${timeoutMs}ms` : (err as Error).message;
        log().warn(`[License Verify] license.${what}.fetch_failed reason=${reason}`);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchSigned(url: string): Promise<KeySet | null> {
    const body = objectOf(await getJson(siblingUrl(url, 'jwks.sig'), 'key_set'));
    if (typeof body.token !== 'string') return null;
    const set = await readSignedKeySet(body.token);
    if (!set) {
        log().warn('[License Verify] the signed key set does not verify against a key built into this server: ignored');
        return null;
    }
    // An answer from before the set this server keeps would bring back a key that set revoked.
    const kept = await storedKeySet();
    if (kept && set.issuedAt < kept.issuedAt) {
        log().warn('[License Verify] the signed key set is older than the one this server keeps: ignored');
        return kept;
    }
    stored = set;
    storedLoaded = true;
    configStore().setConfig(SIGNED_KEY_SET_CONFIG_KEY, { token: body.token, storedAt: new Date().toISOString() })
        .catch((err: unknown) => bestEffort('license/trustKeys:storeKeySet', err));
    return set;
}

/** Development only: the published key sets as they are, without a signature over them. */
async function fetchUnsigned(url: string): Promise<KeySet | null> {
    const doc = await getJson(url, 'jwks');
    if (doc === null) return null;
    const set = emptySet();
    rsaKeysOf(doc, set);
    const pqUrl = (process.env.LICENSE_PQ_JWKS_URL ?? '').trim() || siblingUrl(url, 'jwks-pq.json');
    pqKeysOf(await getJson(pqUrl, 'jwks_pq'), set);
    if (!warnedUnsigned && (set.rsa.size > 0 || set.pq.size > 0)) {
        warnedUnsigned = true;
        log().warn('[License Verify] an unsigned key set is accepted outside a release image only');
    }
    rememberKnownKeys(set).catch((err: unknown) => bestEffort('license/trustKeys:rememberKnownKeys', err));
    return set;
}

async function refreshOnce(url: string): Promise<void> {
    const now = Date.now();
    const signed = await fetchSigned(url);
    const set = signed ?? (pinnedOnly() ? null : await fetchUnsigned(url));
    if (set) live = { fetchedAt: now, set, signed: signed !== null };
}

/** Read the key set again when the last one is older than LICENSE_JWKS_CACHE_SECONDS, or empty. */
function refreshKeySet(): Promise<void> {
    const url = jwksUrl();
    if (!url) return Promise.resolve();
    const fresh = Date.now() - live.fetchedAt < envInt('LICENSE_JWKS_CACHE_SECONDS', 300, { min: 0 }) * 1000;
    if (fresh && (live.set.rsa.size > 0 || live.set.pq.size > 0)) return Promise.resolve();
    refreshing ??= refreshOnce(url).finally(() => { refreshing = null; });
    return refreshing;
}

/** The last signed key set this server accepted, verified again against the pinned keys. */
async function storedKeySet(): Promise<KeySet | null> {
    if (storedLoaded) return stored;
    storedLoaded = true;
    try {
        const saved = objectOf(await configStore().getConfig(SIGNED_KEY_SET_CONFIG_KEY));
        stored = saved.token === undefined ? null : await readSignedKeySet(saved.token);
    } catch (err) {
        bestEffort('license/trustKeys:storedKeySet', err);
        stored = null;
    }
    return stored;
}

// ── Keys remembered from an unsigned key set (development only) ─────────────

const ts = (s: string | null | undefined): number => (s ? Date.parse(s) || 0 : 0); // epoch ms; missing or unparsable = 0, the oldest

async function readKnownKeys(): Promise<Record<string, KnownKey>> {
    try {
        const saved = await configStore().getConfig(KNOWN_KEYS_CONFIG_KEY);
        return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, KnownKey> : {};
    } catch {
        return {};
    }
}

/** Keep the 16 most recently used keys of the last 90 days. */
export async function writeKnownKeys(map: Record<string, KnownKey>): Promise<void> {
    try {
        const now = Date.now();
        const entries = Object.entries(map)
            .filter(([, v]) => v && v.pem && (now - ts(v.lastUsedAt || v.firstSeenAt)) < KNOWN_KEYS_STALE_MS)
            .sort((a, b) => ts(b[1].lastUsedAt) - ts(a[1].lastUsedAt))
            .slice(0, KNOWN_KEYS_MAX);
        await configStore().setConfig(KNOWN_KEYS_CONFIG_KEY, Object.fromEntries(entries));
    } catch (err) {
        bestEffort('license/trustKeys:writeKnownKeys', err);
    }
}

async function rememberKnownKeys(set: KeySet): Promise<void> {
    if (set.rsa.size === 0 && set.revoked.size === 0) return;
    const map = await readKnownKeys();
    const nowIso = new Date().toISOString();
    for (const [kid, key] of set.rsa) {
        map[kid] = { pem: key.export({ type: 'spki', format: 'pem' }).toString(), firstSeenAt: map[kid]?.firstSeenAt || nowIso, lastUsedAt: nowIso };
    }
    for (const kid of set.revoked) delete map[kid];
    await writeKnownKeys(map);
}

async function knownKey(kid: string): Promise<string | null> {
    const known = await readKnownKeys();
    const entry = known[kid];
    if (!entry?.pem) return null;
    entry.lastUsedAt = new Date().toISOString();
    writeKnownKeys(known).catch((err: unknown) => bestEffort('license/trustKeys:writeKnownKeys', err));
    return entry.pem;
}

// ── Resolution ──────────────────────────────────────────────────────────────

async function keySets(): Promise<{ sets: KeySet[]; revoked: Set<string> }> {
    await refreshKeySet();
    const sets: KeySet[] = [];
    const fresh = live.set.rsa.size > 0 || live.set.pq.size > 0 || live.set.revoked.size > 0;
    if (fresh) sets.push(live.set);
    // A key set that was accepted before bridges the time the licence server cannot be reached.
    if (jwksUrl() && !(fresh && live.signed)) {
        const kept = await storedKeySet();
        if (kept) sets.push(kept);
    }
    return { sets, revoked: new Set(sets.flatMap((s) => [...s.revoked])) };
}

/**
 * The RS256 key for a kid: a pinned key, then the key set, then (development) a key remembered
 * from an unsigned key set. A kid nobody knows, and a token without one, get the first pinned
 * key: the signature check then fails when it is not the signer's. A revoked kid gets no key of
 * its own.
 */
export async function resolveRsaKey(kid: string | number | null | undefined): Promise<KeyObject | string | null> {
    const pinned = pinnedKeys().rsa;
    const name = kid === null || kid === undefined ? '' : String(kid);
    if (!name) return pinned[0]?.pem ?? null;
    const { sets, revoked } = await keySets();
    const fallback = pinned.find((k) => !revoked.has(k.kid))?.pem ?? null;
    if (revoked.has(name)) return fallback;
    const own = pinned.find((k) => k.kid === name);
    if (own) return own.pem;
    for (const set of sets) {
        const key = set.rsa.get(name);
        if (key) return key;
    }
    if (!pinnedOnly()) {
        try {
            const remembered = await knownKey(name);
            if (remembered) return remembered;
        } catch (err) {
            bestEffort('license/trustKeys:knownKey', err);
        }
    }
    return fallback;
}

/** The ML-DSA-87 key for a kid: a pinned key, then the key set. No key for a revoked or unknown kid. */
export async function resolvePqKey(kid: string | null | undefined): Promise<KeyObject | null> {
    if (!kid) return null;
    const { sets, revoked } = await keySets();
    if (revoked.has(kid)) return null;
    const own = pinnedKeys().pq.find((k) => k.kid === kid);
    if (own) return own.key;
    for (const set of sets) {
        const key = set.pq.get(kid);
        if (key) return key;
    }
    return null;
}

// ── Boot ────────────────────────────────────────────────────────────────────

/**
 * Boot: say which keys this server trusts, and check again what earlier runs stored. On a
 * release image the keys remembered without a signature are dropped, and a stored key set that no
 * longer verifies against the pinned keys is removed. Never throws.
 */
export async function start(): Promise<void> {
    try {
        const pinned = pinnedKeys();
        const kids = (keys: TrustKey[]): string => keys.map((k) => `${k.kid} (${k.source})`).join(', ') || 'none';
        const mode = isReleaseImage() ? 'release image' : pinnedOnly() ? 'NODE_ENV=production' : 'development';
        log().info(`[License Verify] trust keys (${mode}): RS256 ${kids(pinned.rsa)}; ${PQ_ALG} ${kids(pinned.pq)}`);
        if (!pinnedOnly()) return;
        if (pinned.rsa.length === 0) log().warn('[License Verify] no RS256 licence key is built into this image: licences, grants and module packages cannot be verified');
        const config = configStore();
        const known = await config.getConfig(KNOWN_KEYS_CONFIG_KEY);
        if (known && typeof known === 'object' && Object.keys(known).length > 0) {
            await config.deleteConfig(KNOWN_KEYS_CONFIG_KEY);
            log().info(`[License Verify] ${Object.keys(known).length} remembered signing key(s) without a signed key set were dropped`);
        }
        const saved = objectOf(await config.getConfig(SIGNED_KEY_SET_CONFIG_KEY));
        if (saved.token !== undefined && !(await readSignedKeySet(saved.token))) {
            await config.deleteConfig(SIGNED_KEY_SET_CONFIG_KEY);
            stored = null;
            log().warn('[License Verify] the stored key set no longer verifies against a key built into this server: removed');
        }
    } catch (err) {
        log().warn('[License Verify] trust key check at boot failed:', (err as Error)?.message || err);
    }
}

// ── Tests ───────────────────────────────────────────────────────────────────

/** Tests: another trust directory and release marker (null: the real ones), and nothing remembered from before. */
export function __resetForTests(options: { trustDir?: string | null; releaseMarker?: string | null } = {}): void {
    __resetPinnedForTests(options);
    warnedUnsigned = false;
    live = { fetchedAt: 0, set: emptySet(), signed: false };
    stored = null;
    storedLoaded = false;
    refreshing = null;
}
