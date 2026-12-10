// @typecheck strict
/**
 * The keys of the memory store (stores/memoryCrypto.js): the two child keys
 * derived from an owner's key, the additional data of a sealed column, and the
 * key_hash of a canonical (type, subject, attribute) key.
 */

const crypto = require('crypto');
const { mapRing, ringCandidates } = require('../security/keyRing.mts');

const HKDF_SALT = Buffer.from('beeflow:memory:hkdf-salt:v1');

/**
 * @typedef MemoryKeys
 * @property {Buffer} enc    AES-256-GCM key for the sealed columns
 * @property {Buffer} index  HMAC key for key_hash
 */

/** @param {Buffer} dek @returns {MemoryKeys} */
function memoryKeys(dek) {
    const child = (/** @type {Buffer} */ key, /** @type {string} */ info) => Buffer.from(crypto.hkdfSync('sha256', key, HKDF_SALT, info, 32));
    // A project's key ring seals under its active version; the blind index stays on the first version, so a
    // rotation does not make the canonical dedupe miss the rows written before it.
    const indexBase = ringCandidates(dek)[0] || dek;
    return { enc: mapRing(dek, (key) => child(key, 'beeflow:memory:v1:enc')), index: child(indexBase, 'beeflow:memory:v1:keyhash') };
}

/** @param {string} memoryId @param {string} field */
function memoryAad(memoryId, field) {
    return `bfmem:v1:${memoryId}:${field}`;
}

/**
 * @param {string} s
 */
const normPart = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The canonical string a key_hash is computed over.
 * @param {string} type
 * @param {string} subject
 * @param {string} attribute
 */
function canonicalKey(type, subject, attribute) {
    return `${normPart(type)}|${normPart(subject)}|${normPart(attribute)}`;
}

/**
 * The three normalised parts of a canonical key, for SQL fallbacks.
 * @param {string} type
 * @param {string} subject
 * @param {string} attribute
 */
function canonicalParts(type, subject, attribute) {
    return [normPart(type), normPart(subject), normPart(attribute)];
}

/**
 * The key_hash to STORE.
 * @param {{type: string, subject: string, attribute: string}} parts
 * @param {{ encrypt: boolean, keys: MemoryKeys | null }} ctx
 */
function keyHashForWrite(parts, ctx) {
    const canon = canonicalKey(parts.type, parts.subject, parts.attribute);
    if (ctx.encrypt && ctx.keys) return crypto.createHmac('sha256', ctx.keys.index).update(canon).digest('hex');
    return crypto.createHash('sha256').update(canon).digest('hex');
}

/**
 * Every key_hash an equal key may have been stored under: the plain digest
 * (rows written before encryption was on) and, when a key is at hand, the HMAC.
 * @param {{type: string, subject: string, attribute: string}} parts
 * @param {{ keys: MemoryKeys | null }} ctx
 * @returns {string[]}
 */
function keyHashCandidates(parts, ctx) {
    const canon = canonicalKey(parts.type, parts.subject, parts.attribute);
    const out = [crypto.createHash('sha256').update(canon).digest('hex')];
    if (ctx.keys) out.push(crypto.createHmac('sha256', ctx.keys.index).update(canon).digest('hex'));
    return out;
}

module.exports = { memoryKeys, memoryAad, canonicalKey, canonicalParts, keyHashForWrite, keyHashCandidates };
