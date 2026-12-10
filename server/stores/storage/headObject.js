// @typecheck strict
/**
 * Size + content type of a stored object without transferring the body (split out of stores/storageStore.js, which
 * passes its live state per call). Needed to answer a suffix range (`bytes=-500`) and to emit a correct
 * `416 Content-Range: bytes *\/N`. A sealed object (./sealedObjects.mts) reports the length of its plaintext.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { HeadObjectCommand } = require('@aws-sdk/client-s3');
const { fallback } = require('../../utils/bestEffort');
const { plainLength } = require('./sealedObjectPort.mts');

/**
 * @typedef {{ send: (command: unknown) => Promise<{ Metadata?: Record<string, string>, ContentLength?: number, ContentType?: string, ETag?: string, LastModified?: Date }> }} HeadClient
 * @typedef {{ mode: string | null, localPathFor: (key: string) => string, s3: HeadClient | null, bucket: string, mimeByExt: Record<string, string> }} StoreState
 */

/** @param {string} filePath @param {Record<string, string>} mimeByExt */
function localContentType(filePath, mimeByExt) {
    let contentType = 'application/octet-stream';
    try {
        const meta = fs.readFileSync(filePath + '.meta', 'utf8').trim();
        if (meta) contentType = meta;
    } catch (err) { fallback('stores/storageStore:headFile', err); /* no sidecar */ }
    if (contentType === 'application/octet-stream') {
        const ext = path.extname(filePath).toLowerCase();
        if (mimeByExt[ext]) contentType = mimeByExt[ext];
    }
    return contentType;
}

/**
 * @param {string} key
 * @param {StoreState} state
 * @returns {Promise<{ contentLength: number, contentType: string, etag: string | undefined }>}
 */
async function headFile(key, { mode, localPathFor, s3, bucket, mimeByExt }) {
    if (mode === 'local') {
        const filePath = localPathFor(key);
        let stat;
        try {
            stat = fs.statSync(filePath);
        } catch (err) {
            if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') {
                const e = new Error(`Object not found: ${key}`);
                e.name = 'NoSuchKey';
                throw e;
            }
            throw err;
        }
        let metadata = {};
        try { metadata = JSON.parse(fs.readFileSync(filePath + '.tags', 'utf8')) || {}; }
        catch (err) { fallback('stores/storageStore:headFile#2', err); /* no sidecar */ }
        return { contentLength: plainLength(metadata, stat.size), contentType: localContentType(filePath, mimeByExt), etag: `${stat.size}-${Math.round(stat.mtimeMs)}` };
    }
    if (!s3) throw new Error('StorageStore not initialized');
    const response = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return {
        contentLength: plainLength(response.Metadata, Number(response.ContentLength)),
        contentType: response.ContentType || 'application/octet-stream',
        etag: response.ETag || (response.LastModified ? String(response.LastModified.getTime()) : undefined),
    };
}

module.exports = { headFile };
