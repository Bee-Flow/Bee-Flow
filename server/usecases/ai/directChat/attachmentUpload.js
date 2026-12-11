// @typecheck strict
/**
 * Direct Chat: keeping the original of an uploaded file (RustFS), shared by the
 * attachment handlers (routes/ai/directChat/attachmentFormats.js, ./attachmentReading.js). Split out
 * of routes/ai/directChat/attachmentFormats.js; behaviour unchanged.
 */

const crypto = require('crypto');
const log = require('../../../telemetry/log');

/**
 * @param {string | undefined} content
 */
const base64Of = (content) => (content || '').split(',')[1] || content || '';
/**
 * @param {string} name
 */
const safeName = (name) => name.replace(/[^a-zA-Z0-9.\-_]/g, '_');
const uniquePrefix = () => `upload_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

/**
 * Upload an original to RustFS for persistence. Returns the proxy URL, or
 * null when storage is unavailable or the upload failed (logged, non-fatal).
 * `filename` and `buffer` are thunks, evaluated only when storage is there.
 * @param {UploadOriginalArgs} args
 */
async function uploadOriginal({ userId, filename, buffer, contentType, label }) {
    const storageStore = require('../../../stores/storageStore');
    try {
        if (storageStore.isAvailable()) {
            const key = storageStore.buildKey(userId, 'uploads', filename());
            // Sealed under the person's own key: the bucket never holds the original in clear.
            await storageStore.uploadSealedFile(key, buffer(), contentType, { type: 'ud', id: userId });
            const url = storageStore.buildProxyUrl(key);
            log.info(`[DirectChat] Uploaded ${label} to RustFS: ${key}`);
            return { key, url };
        }
    } catch (e) {
        log.warn(`[DirectChat] Failed to upload ${label} to RustFS: ${/** @type {Error} */ (e).message}`);
    }
    return null;
}

module.exports = { base64Of, safeName, uniquePrefix, uploadOriginal };

/**
 * @typedef {{ userId: string,
 *   filename: () => string,
 *   buffer: () => Buffer<ArrayBuffer>,
 *   contentType: string,
 *   label: string }} UploadOriginalArgs
 */
