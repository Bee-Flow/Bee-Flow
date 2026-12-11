#!/usr/bin/env node
/**
 * sign.mjs — inject a `signature.jws` into an existing `.bfmod`.
 *
 * Reads integrity.json + manifest.json from the ZIP, builds the pinned
 * package-signature payload, signs it RS256 (RSA-SHA256, PKCS#1 v1.5) with the
 * given private key, and rewrites the ZIP with signature.jws added. With
 * `--pq-key` the payload also carries a second, post-quantum signature
 * (ML-DSA-87), which the product asks for once its crypto transition window
 * has closed.
 *
 * Pinned package-signature contract (must match server/modules/packageVerify.js
 * and the hub's package signer):
 *   header  = { alg:'RS256', typ:'JWT', kid }
 *   payload = { iss:'license.beeflow.nl/modules', module_id, version,
 *               integrity_sha256:<hex sha256 of integrity.json bytes>,
 *               iat, min_app_version, host_api_version }
 *   kid     = sha256(<SPKI public PEM string>).slice(0,16)   // matches verify.js kidForPem
 *
 * The second signature (bf-pqs-v1, must match server/license/pqs.mts):
 *   payload.pqs = { v:1, alg:'ML-DSA-87', kid:<pq kid>, sig:<base64url> }
 *   sig    = ML-DSA-87 (FIPS 204, pure, empty context) over
 *            "bf-pqs-v1." + <header segment> + "." + base64url(canonical JSON of the payload without pqs)
 *   pq kid = sha256(<SPKI DER of the ML-DSA-87 public key>).slice(0,16)
 *   The RS256 signature is then taken over the payload that holds `pqs`.
 *
 * Takes an RSA keypair (2048 bits or more), PKCS8 private / SPKI public — the
 * format the (private) license server's keypair generator writes, and what
 * `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072` produces.
 * If --pub is omitted the public key is derived from the private key. The
 * ML-DSA-87 key is a PKCS8 private key PEM (`openssl genpkey -algorithm
 * ML-DSA-87` with OpenSSL 3.5, or the license server's generator); ML-DSA
 * needs Node 24 or newer.
 *
 * Usage:  node scripts/sign.mjs <file.bfmod> <private-key.pem> [--pub <public.pem>]
 *                                [--pq-key <ml-dsa-87-private-key.pem>] [--license-class free]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

const PQ_ALG = 'ML-DSA-87';
const PQ_KEY_TYPE = 'ml-dsa-87';
const PQS_DOMAIN = 'bf-pqs-v1.';

/** @param {crypto.BinaryLike} buf */
function sha256hex(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

/** @param {string | Uint8Array} input */
const b64url = (input) => Buffer.from(input).toString('base64url');

/**
 * kid = sha256(SPKI public PEM string).slice(0,16) — mirrors verify.js kidForPem:
 * of the key the PEM holds, as Node writes it, so line endings do not change it.
 * @param {string | Buffer} publicPem
 */
function kidForPem(publicPem) {
    let pem = publicPem;
    try {
        pem = crypto.createPublicKey(publicPem).export({ type: 'spki', format: 'pem' });
    } catch { /* not a key: the kid of the text as it stands */ }
    return crypto.createHash('sha256').update(pem).digest('hex').slice(0, 16);
}

/**
 * @param {object} header
 * @param {object} payload
 * @param {string} privatePem
 * @returns {string}
 */
function signJws(header, payload, privatePem) {
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), {
        key: privatePem,
        padding: crypto.constants.RSA_PKCS1_PADDING,
    });
    return `${signingInput}.${b64url(sig)}`;
}

/**
 * Deterministic JSON (bf-pqs-v1): object keys sorted by UTF-16 code unit at
 * every depth, arrays in order, no whitespace, undefined dropped. Written out
 * by hand: an object iterates integer-like keys in numeric order whatever the
 * insertion order.
 * @param {unknown} value
 * @returns {string | undefined}
 */
function canonicalJson(value) {
    let v = value;
    if (v !== null && typeof v === 'object' && typeof (/** @type {{ toJSON?: unknown }} */ (v)).toJSON === 'function') {
        v = (/** @type {{ toJSON: () => unknown }} */ (v)).toJSON();
    }
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((item) => canonicalJson(item) ?? 'null').join(',')}]`;
    const obj = /** @type {Record<string, unknown>} */ (v);
    const parts = [];
    for (const key of Object.keys(obj).sort()) {
        const text = canonicalJson(obj[key]);
        if (text !== undefined) parts.push(`${JSON.stringify(key)}:${text}`);
    }
    return `{${parts.join(',')}}`;
}

/** pq kid = sha256(SPKI DER).slice(0,16) — mirrors server/license/pqs.mts. @param {crypto.KeyObject} publicKey */
function pqKid(publicKey) {
    return crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
}

/**
 * The `pqs` claim for a token with this header and payload (the payload without `pqs`).
 * @param {object} header
 * @param {object} payload
 * @param {string} pqPrivatePem  ML-DSA-87 private key, PKCS8 PEM
 * @returns {{ v: 1, alg: string, kid: string, sig: string }}
 */
function pqsClaim(header, payload, pqPrivatePem) {
    const privateKey = crypto.createPrivateKey(pqPrivatePem);
    if (String(privateKey.asymmetricKeyType) !== PQ_KEY_TYPE) {
        throw new Error(`--pq-key must be an ${PQ_ALG} private key (got ${privateKey.asymmetricKeyType})`);
    }
    const message = Buffer.from(`${PQS_DOMAIN}${b64url(JSON.stringify(header))}.${b64url(canonicalJson(payload) ?? 'null')}`, 'utf8');
    return { v: 1, alg: PQ_ALG, kid: pqKid(crypto.createPublicKey(privateKey)), sig: b64url(crypto.sign(null, message, privateKey)) };
}

/**
 * Sign a `.bfmod` buffer in memory. Returns { buf, kid, jws, pqKid }.
 * @param {Buffer} bfmodBuf
 * @param {string} privatePem  PKCS8 (or PKCS1) RSA private key PEM
 * @param {string} [publicPem] SPKI public key PEM (derived if omitted)
 * @param {{ licenseClass?: 'free'|'paid', pqPrivatePem?: string }} [opts]
 *        licenseClass:'free' pins the module as freely sideloadable — an
 *        air-gapped product accepts it without an offline grant. Absent ⇒ paid.
 *        pqPrivatePem adds the second (ML-DSA-87) signature; `pqKid` is then its kid, else null.
 */
async function signBuffer(bfmodBuf, privatePem, publicPem, opts = {}) {
    const zip = await JSZip.loadAsync(bfmodBuf);

    const integrityFile = zip.file('integrity.json');
    if (!integrityFile) throw new Error('integrity.json missing — pack the module first');
    const integrityBuf = await integrityFile.async('nodebuffer');

    const manifestFile = zip.file('manifest.json');
    if (!manifestFile) throw new Error('manifest.json missing');
    /** @type {{ id?: string, version?: string, minAppVersion?: string, min_app_version?: string, hostApiVersion?: number | string, host_api_version?: number | string }} */
    const manifest = JSON.parse((await manifestFile.async('nodebuffer')).toString('utf8'));

    const pubPem = publicPem
        || crypto.createPublicKey(privatePem).export({ type: 'spki', format: 'pem' });
    const kid = kidForPem(pubPem);

    /** @type {Record<string, unknown>} */
    const payload = {
        iss: 'license.beeflow.nl/modules',
        module_id: manifest.id,
        version: manifest.version,
        integrity_sha256: sha256hex(integrityBuf),
        iat: Math.floor(Date.now() / 1000),
        min_app_version: manifest.minAppVersion || manifest.min_app_version || '0.0.0',
        host_api_version: manifest.hostApiVersion || manifest.host_api_version || 1,
    };
    if (opts.licenseClass === 'free') payload.license_class = 'free';
    const header = { alg: 'RS256', typ: 'JWT', kid };
    // The second signature covers the payload without itself; RS256 then covers both.
    const pqs = opts.pqPrivatePem ? pqsClaim(header, payload, opts.pqPrivatePem) : null;
    if (pqs) payload.pqs = pqs;
    const jws = signJws(header, payload, privatePem);

    zip.file('signature.jws', jws);
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return { buf, kid, jws, pqKid: pqs ? pqs.kid : null };
}

/**
 * Split the command line into the two positional paths and the options.
 * An option that is absent takes nothing out of the positionals: `indexOf`
 * answers -1 for it, and the slot after -1 is argument 0, the .bfmod path.
 * @param {string[]} args
 * @returns {{ bfmodPath?: string, keyPath?: string, pubPath: string | null, licenseClass: string | null, pqKeyPath: string | null }}
 */
function parseSignArgs(args) {
    const valueOf = (/** @type {string} */ name) => {
        const at = args.indexOf(name);
        return { at, value: at >= 0 ? args[at + 1] ?? null : null };
    };
    const pub = valueOf('--pub');
    const lc = valueOf('--license-class');
    const pq = valueOf('--pq-key');
    const skip = new Set([pub.at, lc.at, pq.at].filter(i => i >= 0).flatMap(i => [i, i + 1]));
    const positional = args.filter((a, i) => !skip.has(i));
    return { bfmodPath: positional[0], keyPath: positional[1], pubPath: pub.value, licenseClass: lc.value, pqKeyPath: pq.value };
}

async function main() {
    const { bfmodPath, keyPath, pubPath, licenseClass, pqKeyPath } = parseSignArgs(process.argv.slice(2));

    if (!bfmodPath || !keyPath) {
        console.error('Usage: node scripts/sign.mjs <file.bfmod> <private-key.pem> [--pub <public.pem>] [--pq-key <ml-dsa-87-private-key.pem>] [--license-class free]');
        process.exit(2);
    }
    if (licenseClass && licenseClass !== 'free' && licenseClass !== 'paid') {
        console.error(`--license-class must be 'free' or 'paid' (got '${licenseClass}')`);
        process.exit(2);
    }

    const privatePem = fs.readFileSync(path.resolve(keyPath), 'utf8');
    const publicPem = pubPath ? fs.readFileSync(path.resolve(pubPath), 'utf8') : undefined;
    const pqPrivatePem = pqKeyPath ? fs.readFileSync(path.resolve(pqKeyPath), 'utf8') : undefined;
    const bfmodBuf = fs.readFileSync(path.resolve(bfmodPath));

    const { buf, kid, pqKid: secondKid } = await signBuffer(bfmodBuf, privatePem, publicPem, {
        licenseClass: licenseClass === 'free' || licenseClass === 'paid' ? licenseClass : undefined,
        pqPrivatePem,
    });
    fs.writeFileSync(path.resolve(bfmodPath), buf);
    console.log(`Signed ${bfmodPath}`);
    console.log(`  kid: ${kid}`);
    if (secondKid) console.log(`  pq kid: ${secondKid} (${PQ_ALG})`);
    else console.log(`  no post-quantum signature (--pq-key): the product accepts this only while its transition window is open`);
    console.log(`  package sha256: ${sha256hex(buf)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error('sign failed:', e.message); process.exit(1); });
}

export { signBuffer, signJws, kidForPem, sha256hex, parseSignArgs, canonicalJson, pqKid };
