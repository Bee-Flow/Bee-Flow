// @typecheck strict
/**
 * The two OneDrive transfers that leave Graph for a pre-authenticated content
 * host: reading a `@microsoft.graph.downloadUrl` and sending the ranged PUTs
 * of an upload session. Neither carries the bearer token. Both use a link only
 * when it is https on a documented drive content host
 * (oneDriveFormat.isDriveContentUrl), go through the SSRF-guarded fetch with
 * a time-out, and never let fetch follow a redirect: a download follows one by
 * hand, only to such a host again; an upload follows none, so a chunk is never
 * replayed to wherever a 3xx points. A download is read under the size cap,
 * whatever Content-Length says.
 */

'use strict';

const { SpreadsheetSourceError, fromHttp } = require('../errors');
const { provider, UPLOAD_CHUNK, DOWNLOAD_TIMEOUT_MS, DOWNLOAD_MAX_REDIRECTS, isDriveContentUrl, graphError } = require('./oneDriveFormat');
const ssrfGuard = require('../../../../../utils/ssrfGuard');
const { readBytesBounded } = require('../../../../http/httpResponseLimits');
const { bestEffort } = require('../../../../../utils/bestEffort');

/** @typedef {import('./oneDriveFormat').DriveItem} DriveItem */
/** @typedef {ReturnType<typeof import('./oneDriveFormat').refusalRef>} Ref */

/**
 * @param {{ body?: ReadableStream | null }} res
 * @param {string} where
 */
async function discard(res, where) {
    await res.body?.cancel().catch((/** @type {unknown} */ e) => bestEffort(`core/dataEngine/sources/spreadsheetFile/providers/oneDriveTransfer:${where}`, e));
}

/** @param {unknown} e */
const failureKind = (e) => (e && /** @type {Error} */ (e).name === 'TimeoutError' ? 'timeout' : 'network error');

/**
 * GET a content link, following a redirect only while it stays on a content host.
 * @param {Ref} ref
 * @param {string} link
 * @returns {Promise<Response>}
 */
async function fetchContent(ref, link) {
    let url = link;
    for (let hop = 0; ; hop++) {
        if (!isDriveContentUrl(url)) {
            throw new SpreadsheetSourceError(502, 'spreadsheet_unavailable', 'OneDrive gave a download link outside its own content hosts; the file was not fetched.', { ref });
        }
        // Read off the module at call time, so a test can stand in for it. safeFetch answers with
        // undici's own Response, whose header iterator lacks the [Symbol.dispose] of the global type.
        const res = /** @type {Response} */ (/** @type {unknown} */ (await ssrfGuard.safeFetch(url, { redirect: 'manual', timeoutMs: DOWNLOAD_TIMEOUT_MS })));
        if (res.status < 300 || res.status > 399) return res;
        await discard(res, 'fetchContent');
        const location = res.headers.get('location');
        if (!location || hop >= DOWNLOAD_MAX_REDIRECTS) {
            throw new SpreadsheetSourceError(502, 'spreadsheet_unavailable', 'OneDrive redirected the download too often; the file was not fetched.', { ref });
        }
        url = new URL(location, url).toString();
    }
}

/**
 * The bytes behind a download link, read under `maxBytes` (null = no cap).
 * @param {Ref} ref
 * @param {string} link
 * @param {{ maxBytes?: number|null, name?: string }} opts
 * @returns {Promise<Buffer>}
 */
async function readContent(ref, link, { maxBytes = null, name = '' }) {
    const unavailable = (/** @type {unknown} */ e) => new SpreadsheetSourceError(503, 'spreadsheet_unavailable', `OneDrive did not deliver the file (${failureKind(e)}).`, { ref });
    const res = await fetchContent(ref, link).catch((/** @type {unknown} */ e) => {
        throw e instanceof SpreadsheetSourceError ? e : unavailable(e);
    });
    if (!res.ok) {
        await discard(res, 'readContent');
        throw fromHttp(provider, res.status, '', 'file', { ref });
    }
    // Read under the cap: past it the stream is cancelled, whatever Content-Length said.
    const { buffer, truncated } = await readBytesBounded(res, { byteCap: maxBytes || Infinity }).catch((/** @type {unknown} */ e) => { throw unavailable(e); });
    if (truncated || !buffer) {
        throw new SpreadsheetSourceError(413, 'spreadsheet_too_large', `"${name}" is larger than ${Math.round(Number(maxBytes) / 1048576)} MB.`, { ref });
    }
    return buffer;
}

/**
 * The ranged PUTs of an upload session; the item Graph answers the last one with, or null.
 * @param {Ref} ref
 * @param {string} uploadUrl
 * @param {Buffer} buffer
 * @returns {Promise<DriveItem|null>}
 */
async function uploadChunks(ref, uploadUrl, buffer) {
    if (!isDriveContentUrl(uploadUrl)) {
        throw new SpreadsheetSourceError(502, 'spreadsheet_unavailable', 'OneDrive gave an upload address outside its own content hosts; nothing was sent.', { ref });
    }
    let item = null;
    for (let start = 0; start < buffer.length; start += UPLOAD_CHUNK) {
        const end = Math.min(start + UPLOAD_CHUNK, buffer.length);
        const chunk = buffer.subarray(start, end);
        /** @type {Response} */
        let res;
        try {
            // Read off the module at call time, so a test can stand in for it.
            // undici's Response, read as the global one (see fetchContent).
            res = /** @type {Response} */ (/** @type {unknown} */ (await ssrfGuard.safeFetch(uploadUrl, {
                method: 'PUT',
                headers: {
                    'Content-Length': String(chunk.length),
                    'Content-Range': `bytes ${start}-${end - 1}/${buffer.length}`,
                },
                // A Node Buffer is backed by a plain (not shared) ArrayBuffer.
                body: /** @type {Uint8Array<ArrayBuffer>} */ (chunk),
                redirect: 'manual',
                timeoutMs: DOWNLOAD_TIMEOUT_MS,
            })));
        } catch (e) {
            throw new SpreadsheetSourceError(503, 'spreadsheet_unavailable', `OneDrive dropped the upload (${failureKind(e)}).`, { ref });
        }
        if (res.status >= 300 && res.status <= 399) {
            await discard(res, 'uploadChunks');
            throw new SpreadsheetSourceError(502, 'spreadsheet_unavailable', 'OneDrive redirected the upload; the rest of the file was not sent.', { ref });
        }
        if (!res.ok) {
            const { message } = await graphError(res);
            throw fromHttp(provider, res.status, message, 'file', { ref });
        }
        if (res.status === 200 || res.status === 201) item = await res.json().catch(/** @returns {null} */ () => null);
    }
    return item;
}

module.exports = { readContent, uploadChunks };
