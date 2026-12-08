/**
 * The licence keys this server trusts by itself (trustKeys.mts adds the licence server's key set).
 *
 * On a release image the trust keys are the files in `license/trust/` and nothing else: they are
 * built into the image (`rs256-<kid>.pub`, `ml-dsa-87-<kid>.pub`, SPKI PEM; a file is read for
 * what it holds, the name is for people). The settings that name a key at run time
 * (LICENSE_PUBLIC_KEY, LICENSE_PUBLIC_KEY_FILE, LICENSE_ALLOW_BUNDLED_KEY, LICENSE_PQ_PUBLIC_KEY,
 * LICENSE_PQ_PUBLIC_KEY_FILE, and MODULES_PUBLIC_KEY / MODULES_PUBLIC_KEY_FILE for module
 * packages) are for development: on a release image they are ignored, with one warning in the
 * log. Another trust directory is a build argument of the image (LICENSE_TRUST_DIR in
 * server/Dockerfile), never a setting of the running server.
 *
 * A release image is one whose build wrote the marker `license/trust/.release-image` (the runtime
 * stage of server/Dockerfile does), so NODE_ENV cannot switch the settings back on. NODE_ENV=production
 * without the marker counts as a release image too. A checkout (`npm run dev:server`, the tests)
 * has no marker.
 *
 * The kid of an RS256 key is the first 16 hex characters of sha256 over its SPKI PEM as Node
 * writes it; the kid of an ML-DSA-87 key is the same over its SPKI DER (pqs.mts).
 */

import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pqKid, PQ_ALG, PQ_KEY_TYPE } from './pqs.mts';

const nodeRequire = createRequire(import.meta.url);

interface LogPort { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void }
const log = (): LogPort => nodeRequire('../telemetry/log.js') as LogPort;
const bestEffort = (where: string, err: unknown): void => {
    (nodeRequire('../utils/bestEffort.js') as { bestEffort: (where: string, err: unknown) => void }).bestEffort(where, err);
};

const MIN_RSA_BITS = 2048;

const DEFAULT_TRUST_DIR = path.join(import.meta.dirname, 'trust');
const BUNDLED_KEY_PATH = path.join(import.meta.dirname, 'bundled-public-key.pem');
const RELEASE_MARKER_PATH = path.join(DEFAULT_TRUST_DIR, '.release-image');
const MODULE_ENV = ['MODULES_PUBLIC_KEY', 'MODULES_PUBLIC_KEY_FILE'] as const;
const OVERRIDE_ENV = ['LICENSE_PUBLIC_KEY', 'LICENSE_PUBLIC_KEY_FILE', 'LICENSE_ALLOW_BUNDLED_KEY', 'LICENSE_PQ_PUBLIC_KEY', 'LICENSE_PQ_PUBLIC_KEY_FILE', ...MODULE_ENV] as const;

export type KeySource = 'pinned' | 'env' | 'file' | 'bundled' | 'test';
export interface TrustKey {
    kid: string;
    key: KeyObject;
    /** The PEM as it was given (a file's content, the setting's value). */
    pem: string;
    source: KeySource;
}
export interface PinnedKeys { rsa: TrustKey[]; pq: TrustKey[] }

let releaseMarker = RELEASE_MARKER_PATH;
let releaseImage: boolean | null = null;

/** True when this server runs from a release image: its build wrote the marker. Read once. */
export function isReleaseImage(): boolean {
    releaseImage ??= fs.existsSync(releaseMarker);
    return releaseImage;
}

/**
 * True when only the keys built into the image count: on a release image, whatever NODE_ENV says,
 * and with NODE_ENV=production.
 */
export const pinnedOnly = (): boolean => isReleaseImage() || process.env.NODE_ENV === 'production';

let trustDir = DEFAULT_TRUST_DIR;
let trustDirKeys: PinnedKeys | null = null;
let pinnedCache: { stamp: string; keys: PinnedKeys } | null = null;
let testRsaPem: string | null = null;
let testPqPems: string[] | null = null;
let warnedOverride = false;

// ── Kids ────────────────────────────────────────────────────────────────────

const sha16 = (data: string | Buffer): string => crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);

/** The kid of an RS256 public key. */
export function rsaKid(key: KeyObject): string {
    return sha16(key.export({ type: 'spki', format: 'pem' }).toString());
}

/**
 * The kid of a public key given as PEM: of the key it holds when it parses (so line endings and a
 * missing last newline do not change it), else of the text as it stands.
 */
export function kidForPem(pem: string | Buffer | null | undefined): string | null {
    if (!pem) return null;
    try {
        const key = crypto.createPublicKey(pem);
        return String(key.asymmetricKeyType) === PQ_KEY_TYPE ? pqKid(key) : rsaKid(key);
    } catch {
        return sha16(pem);
    }
}

// ── Pinned keys ─────────────────────────────────────────────────────────────

/** An RSA key long enough to sign a licence. */
export function isRsa(key: KeyObject): boolean {
    return key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_RSA_BITS;
}

function trustKey(pem: string, source: KeySource): { alg: 'rsa' | 'pq'; entry: TrustKey } | null {
    const key = crypto.createPublicKey(pem);
    if (String(key.asymmetricKeyType) === PQ_KEY_TYPE) return { alg: 'pq', entry: { kid: pqKid(key), key, pem, source } };
    if (isRsa(key)) return { alg: 'rsa', entry: { kid: rsaKid(key), key, pem, source } };
    return null;
}

/** The name a trust file gets for the key it holds: `rs256-<kid>.pub` or `ml-dsa-87-<kid>.pub`. */
export function trustFileName(pem: string): string | null {
    try {
        const parsed = trustKey(pem, 'pinned');
        return parsed ? `${parsed.alg === 'rsa' ? 'rs256' : PQ_KEY_TYPE}-${parsed.entry.kid}.pub` : null;
    } catch {
        return null;
    }
}

function readTrustDir(): PinnedKeys {
    if (trustDirKeys) return trustDirKeys;
    const out: PinnedKeys = { rsa: [], pq: [] };
    let names: string[] = [];
    try {
        names = fs.readdirSync(trustDir).filter((name) => name.endsWith('.pub')).sort();
    } catch {
        names = [];
    }
    for (const name of names) {
        try {
            const parsed = trustKey(fs.readFileSync(path.join(trustDir, name), 'utf8'), 'pinned');
            if (!parsed) { log().warn(`[License Verify] trust key ${name} is neither RS256 (2048 bits or more) nor ${PQ_ALG}: not used`); continue; }
            out[parsed.alg].push(parsed.entry);
        } catch (err) {
            log().warn(`[License Verify] trust key ${name} could not be read: ${(err as Error).message}`);
        }
    }
    trustDirKeys = out;
    return out;
}

/** One warning per process when a release image is given a key by setting. */
function warnIgnoredOverrides(): void {
    if (warnedOverride) return;
    const set = OVERRIDE_ENV.filter((name) => (process.env[name] ?? '').trim() !== '');
    if (set.length === 0) return;
    warnedOverride = true;
    log().warn(`[License Verify] ${set.join(', ')} ignored: a release image trusts only the keys built into it`);
}

/** The key a development server is given by setting: inline first, then a file. */
function settingKey(inlineName: string, fileName: string): { pem: string; source: KeySource } | null {
    const inline = process.env[inlineName];
    if (inline && inline.includes('BEGIN PUBLIC KEY')) return { pem: inline.replaceAll('\\n', '\n'), source: 'env' };
    const file = process.env[fileName];
    if (file) {
        try {
            return { pem: fs.readFileSync(file, 'utf8'), source: 'file' };
        } catch (err) {
            log().error(`[License Verify] Could not read ${fileName}:`, (err as Error).message);
        }
    }
    return null;
}

function developmentRsaKey(): { pem: string; source: KeySource } | null {
    const fromSetting = settingKey('LICENSE_PUBLIC_KEY', 'LICENSE_PUBLIC_KEY_FILE');
    if (fromSetting) return fromSetting;
    try {
        if (fs.existsSync(BUNDLED_KEY_PATH)) return { pem: fs.readFileSync(BUNDLED_KEY_PATH, 'utf8'), source: 'bundled' };
    } catch (err) {
        bestEffort('license/trustKeys:bundledKey', err);
    }
    return null;
}

function addKey(into: PinnedKeys, want: 'rsa' | 'pq', given: { pem: string; source: KeySource } | null, name: string): void {
    if (!given) return;
    try {
        const parsed = trustKey(given.pem, given.source);
        if (parsed?.alg === want) into[want].push(parsed.entry);
        else log().warn(`[License Verify] ${name} is not ${want === 'rsa' ? 'an RS256 key of 2048 bits or more' : `an ${PQ_ALG} key`}: not used`);
    } catch (err) {
        log().warn(`[License Verify] ${name} could not be read as a public key: ${(err as Error).message}`);
    }
}

/**
 * The keys this server trusts by itself, the first RS256 key being the one a token without a kid
 * is checked against. Release image: the trust directory. Elsewhere: a key given by setting (or
 * the development key file next to this module) first, then the trust directory.
 */
export function pinnedKeys(): PinnedKeys {
    const stamp = [String(pinnedOnly()), ...OVERRIDE_ENV.map((name) => process.env[name] ?? '')].join('\u0000');
    if (pinnedCache?.stamp === stamp) return pinnedCache.keys;
    const keys: PinnedKeys = { rsa: [], pq: [] };
    if (testRsaPem !== null) addKey(keys, 'rsa', { pem: testRsaPem, source: 'test' }, 'the test key');
    for (const pem of testPqPems ?? []) addKey(keys, 'pq', { pem, source: 'test' }, 'the test key');
    if (pinnedOnly()) {
        warnIgnoredOverrides();
    } else {
        if (testRsaPem === null) addKey(keys, 'rsa', developmentRsaKey(), 'the licence public key');
        if (testPqPems === null) addKey(keys, 'pq', settingKey('LICENSE_PQ_PUBLIC_KEY', 'LICENSE_PQ_PUBLIC_KEY_FILE'), 'LICENSE_PQ_PUBLIC_KEY');
    }
    const fromImage = readTrustDir();
    const have = new Set([...keys.rsa, ...keys.pq].map((k) => k.kid));
    for (const k of fromImage.rsa) if (!have.has(k.kid)) keys.rsa.push(k);
    for (const k of fromImage.pq) if (!have.has(k.kid)) keys.pq.push(k);
    pinnedCache = { stamp, keys };
    return keys;
}

/** The RS256 key a token without a kid is checked against, as `{ key: <PEM>, source }`. */
export function loadPublicKey(): { key: string | null; source: KeySource | null } {
    const first = pinnedKeys().rsa[0];
    return first ? { key: first.pem, source: first.source } : { key: null, source: null };
}

/**
 * The RS256 key a development server is given for module packages (MODULES_PUBLIC_KEY as an
 * inline PEM, or MODULES_PUBLIC_KEY_FILE as a path), as PEM. Null on a release image, which
 * verifies module packages against the keys built into it, and says once that the setting is
 * ignored. Read on every call, so a test can set it.
 */
export function modulePublicKeyOverride(): string | null {
    if (pinnedOnly()) {
        warnIgnoredOverrides();
        return null;
    }
    const given = settingKey('MODULES_PUBLIC_KEY', 'MODULES_PUBLIC_KEY_FILE');
    return given ? given.pem : null;
}

// ── Tests ───────────────────────────────────────────────────────────────────

/** Tests: the RS256 key to trust instead of a key given by setting; null clears it. */
export function __setRsaKeyForTests(pem: string | null): void {
    testRsaPem = pem;
    pinnedCache = null;
}

/** Tests: the ML-DSA-87 keys to trust instead of a key given by setting; null clears them. */
export function __setPqKeysForTests(pems: string[] | null): void {
    testPqPems = pems;
    pinnedCache = null;
}

/**
 * Tests: another trust directory and release marker (null: the real ones), both read again, and
 * the warning unsaid.
 */
export function __resetPinnedForTests(options: { trustDir?: string | null; releaseMarker?: string | null } = {}): void {
    if (options.trustDir !== undefined) trustDir = options.trustDir ?? DEFAULT_TRUST_DIR;
    if (options.releaseMarker !== undefined) releaseMarker = options.releaseMarker ?? RELEASE_MARKER_PATH;
    releaseImage = null;
    trustDirKeys = null;
    pinnedCache = null;
    warnedOverride = false;
}
