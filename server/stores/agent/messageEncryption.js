// @typecheck strict
/**
 * Message Encryption - Per-conversation envelope encryption using HKDF + AES-256-GCM
 * Pure crypto module, no database dependency.
 */

const crypto = require('crypto');
const { trackDecrypt } = require('../../auth/decryptAudit');
const log = require('../../telemetry/log');
const { storeError } = require('../lib/storeError');

/** Code on the error thrown when a key was given and the cipher still failed. */
const MESSAGE_ENCRYPTION_FAILED = 'MESSAGE_ENCRYPTION_FAILED';

const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const ENCRYPTION_IV_LENGTH = 12; // NIST recommended for GCM
const HKDF_SALT = Buffer.from('beeflow:msg:hkdf-salt:v1');

/**
 * Derive a per-conversation encryption key from the root DEK using HKDF.
 * @param {import('buffer').WithImplicitCoercion<string>} dekBase64
 * @param {string} conversationId
 */
function deriveConversationKey(dekBase64, conversationId) {
    const dek = Buffer.from(dekBase64, 'base64');
    const info = `beeflow:msg:v2:conv:${conversationId}`;
    return crypto.hkdfSync('sha256', dek, HKDF_SALT, info, 32);
}

/**
 * Build AAD string for v2 encryption.
 * @param {string} userId
 * @param {string} conversationId
 */
function buildAAD(conversationId, userId) {
    return Buffer.from(`v2:user:${userId}:conv:${conversationId}`);
}

/**
 * Encrypt messages JSON using per-conversation derived key + AAD.
 *
 * Without a key the value passes through: that is the caller's decision
 * (the policy said plaintext). With a key the result is ciphertext or an
 * error, never the plaintext: a cipher that fails on a key the policy asked
 * for must not quietly store what it was asked to hide.
 * @param {string} messagesJson
 * @param {string | null} encryptionKeyBase64
 * @param {string | null} [userId]
 * @param {string | null | undefined} conversationId
 */
function encryptMessages(messagesJson, encryptionKeyBase64, conversationId = null, userId = null) {
    if (!encryptionKeyBase64) return messagesJson;

    try {
        /** @type {Buffer<ArrayBuffer>} */
        /** @type {string | boolean} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {string | boolean} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {string | boolean} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {string | boolean} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {string | boolean} */
        /** @type {Buffer<ArrayBuffer> | null} */
        let key, version, aad = null;

        if (conversationId && userId) {
            key = Buffer.from(deriveConversationKey(encryptionKeyBase64, conversationId));
            aad = buildAAD(conversationId, userId);
            version = 'v2';
        } else {
            if (conversationId && !userId) {
                log.warn('[MessageEncryption] v2 encrypt skipped: conversationId provided but userId missing');
            }
            key = Buffer.from(encryptionKeyBase64, 'base64');
            version = true;
        }

        const iv = crypto.randomBytes(ENCRYPTION_IV_LENGTH);
        const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, key, iv, { authTagLength: 16 });
        if (aad) cipher.setAAD(aad);

        let encrypted = cipher.update(messagesJson, 'utf8', 'hex');
        encrypted += cipher.final('hex');
        const authTag = cipher.getAuthTag();

        return JSON.stringify({
            _encrypted: version,
            iv: iv.toString('hex'),
            authTag: authTag.toString('hex'),
            data: encrypted
        });
    } catch (err) {
        log.error('[MessageEncryption] Encryption failed:', /** @type {Error} */ (err).message);
        const failed = storeError(503, MESSAGE_ENCRYPTION_FAILED,
            'Message encryption failed; nothing was saved. Please try again shortly.');
        failed.cause = err;
        throw failed;
    }
}

/**
 * Strict decrypt. Same logic as decryptMessages, but reports WHETHER the
 * stored envelope was actually opened: every fallback path (no key, missing
 * AAD context, auth-tag/decipher failure) returns {ok:false, json:'[]'}.
 * Plaintext (non-envelope) input is {ok:true, json:storedData}. Write paths
 * need this distinction — a lenient '[]' is ambiguous with a genuinely empty
 * history and invites overwriting still-recoverable ciphertext.
 * @param {string} storedData
 * @param {string | null | undefined} encryptionKeyBase64
 * @param {string | null | undefined} conversationId
 * @param {string | null} [userId]
 */
function tryDecryptMessages(storedData, encryptionKeyBase64, conversationId = null, userId = null) {
    try {
        const parsed = JSON.parse(storedData);

        if (!parsed._encrypted) return { ok: true, json: storedData };

        // Track decrypt operation for anomaly detection
        trackDecrypt(userId, conversationId);

        if (!encryptionKeyBase64) {
            log.warn('[MessageEncryption] Encrypted data but no key provided');
            return { ok: false, json: '[]' };
        }

        /** @type {Buffer<ArrayBuffer>} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {Buffer<ArrayBuffer> | null} */
        /** @type {Buffer<ArrayBuffer> | null} */
        let key, aad = null;

        if (parsed._encrypted === 'v2') {
            if (!conversationId || !userId) {
                log.error('[MessageEncryption] v2 decrypt failed: missing conversationId or userId for AAD');
                return { ok: false, json: '[]' };
            }
            key = Buffer.from(deriveConversationKey(encryptionKeyBase64, conversationId));
            aad = buildAAD(conversationId, userId);
        } else {
            key = Buffer.from(encryptionKeyBase64, 'base64');
        }

        const iv = Buffer.from(parsed.iv, 'hex');
        const authTag = Buffer.from(parsed.authTag, 'hex');
        const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, key, iv, { authTagLength: 16 });
        if (aad) decipher.setAAD(aad);
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(parsed.data, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return { ok: true, json: decrypted };
    } catch (err) {
        // Non-JSON input is plaintext passthrough, not a decrypt failure.
        if (err instanceof SyntaxError) return { ok: true, json: storedData };
        log.error('[MessageEncryption] Decryption failed:', /** @type {Error} */ (err).message);
        return { ok: false, json: '[]' };
    }
}

/**
 * Decrypt messages JSON. Handles both v1 (raw DEK) and v2 (HKDF + AAD) formats.
 * Lenient: every failure decodes to '[]' (read paths render an empty history).
 * @param {string} storedData
 * @param {string | null | undefined} encryptionKeyBase64
 * @param {string | null | undefined} conversationId
 * @param {string | null} [userId]
 */
function decryptMessages(storedData, encryptionKeyBase64, conversationId = null, userId = null) {
    return tryDecryptMessages(storedData, encryptionKeyBase64, conversationId, userId).json;
}

module.exports = {
    deriveConversationKey,
    buildAAD,
    encryptMessages,
    decryptMessages,
    tryDecryptMessages
};
