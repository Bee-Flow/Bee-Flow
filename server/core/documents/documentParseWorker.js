// @typecheck strict
'use strict';
/**
 * The worker side of ./documentParsePool.js: holds the document parsers
 * loaded and answers one parse at a time. A parse that overruns its deadline
 * or its memory ceiling is ended from the outside; nothing here needs to know.
 * A job with `kind: 'ooxml'` is an Office package job (./ooxml/worker.mts), one with
 * `kind: 'pagePictures'` a page-picture job (./pagePictures/job.mts); neither reply throws.
 */

const { parentPort } = require('worker_threads');
const { parseInProcess } = require('./documentParser');

if (!parentPort) throw new Error('documentParseWorker must run as a worker thread');
const port = parentPort;

port.on('message', async (/** @type {{ kind?: string, buffer: Uint8Array, mimeType: string, filename: string, options: object }} */ job) => {
    if (job.kind === 'ooxml') {
        const { runOoxmlJobMessage } = /** @type {typeof import('./ooxml/worker.mts')} */ (require('./ooxml/worker.mts'));
        port.postMessage(await runOoxmlJobMessage(/** @type {import('./ooxml/worker.mts').OoxmlWorkerJob} */ (/** @type {unknown} */ (job))));
        return;
    }
    if (job.kind === 'pagePictures') {
        const { runPagePicturesJobMessage } = /** @type {typeof import('./pagePictures/job.mts')} */ (require('./pagePictures/job.mts'));
        port.postMessage(await runPagePicturesJobMessage(/** @type {import('./pagePictures/job.mts').PagePicturesJob} */ (/** @type {unknown} */ (job))));
        return;
    }
    try {
        const buffer = Buffer.isBuffer(job.buffer) ? job.buffer : Buffer.from(job.buffer.buffer, job.buffer.byteOffset, job.buffer.byteLength);
        const text = await parseInProcess(buffer, job.mimeType, job.filename, job.options);
        port.postMessage({ ok: true, text });
    } catch (err) {
        port.postMessage({ ok: false, error: /** @type {Error} */ (err)?.message || String(err) });
    }
});
