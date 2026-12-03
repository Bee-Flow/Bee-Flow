// @ts-check
/**
 * The HTTP wrapper around the converter (node:http, no framework).
 *
 *   GET  /health                       200 { status, version, active, queued, concurrency, intake }
 *                                      intake: how many requests to keep in flight here so every slot is busy and
 *                                      waiting files of one kind can share a process: min(queueMax,
 *                                      concurrency x batchMax), at least concurrency; the server follows it.
 *                                      Never more than the queue holds: a slot stays taken until its office
 *                                      process has exited, after its files were answered
 *   POST /convert?format=docx          body = the file; 200 application/pdf
 *        (or the header X-Office-Format)
 *        X-Office-Priority: interactive | background
 *                                      `background` for a conversion made ahead of need; it waits behind every
 *                                      interactive one (src/limiter.mjs). Absent or anything else: interactive.
 *
 * Refusals: 401 a key is configured and the request does not carry it; 413 the file is larger than
 * OFFICE_RENDER_MAX_INPUT_BYTES; 415 a format it does not convert; 429 every slot and queue place is taken
 * (Retry-After); 422 LibreOffice could not convert the file, or its output is not a PDF or too large; 504 the
 * conversion ran past OFFICE_RENDER_TIMEOUT_MS.
 *
 * The file is written to a job directory of its own only once a slot is free, and the directory is deleted when
 * the answer has been sent (or the caller went away). Files of one kind that wait together may be converted in
 * one office process (conversionExecutor, src/batch.mjs; OFFICE_RENDER_BATCH_MAX); spreadsheets and files over
 * BATCH_FILE_MAX_BYTES always get a process of their own (batchGroupOf). The PDF is accepted only when it starts with `%PDF-`.
 * Nothing about a file (name, content) is logged: only its format, size and how long it took.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { moduleOf, normaliseFormat } from './formats.mjs';
import { BusyError, priorityOf } from './limiter.mjs';
import { ConversionFailedError, ConversionTimeoutError } from './soffice.mjs';

class TooLargeError extends Error {}

/** Files larger than this are never batched: the start-up they would share is small next to their own work. */
export const BATCH_FILE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The batch a file may join: Word files with Word files, presentations with presentations. Spreadsheets always
 * get a process of their own: measured with a LibreOffice development build, five workbooks in one process took
 * 46 s against 10 s in five processes (each later load in the same process was slow).
 * @param {string} format @param {number} declaredBytes
 */
export function batchGroupOf(format, declaredBytes) {
    const module = moduleOf(format);
    if (module === 'calc' || !Number.isFinite(declaredBytes) || declaredBytes > BATCH_FILE_MAX_BYTES) return '';
    return module;
}

/**
 * @typedef {{ jobDir: string, inputPath: string, format: string }} Job
 * @typedef {(job: Job) => Promise<string>} Converter
 * @typedef {(jobs: Job[], done: (i: number, err: Error | null, pdf?: string) => void) => Promise<number[]>} BatchConverter
 * @typedef {{ info: (msg: string, fields?: object) => void, warn: (msg: string, fields?: object) => void }} Log
 * @typedef {{
 *   config: import('./config.mjs').RenderConfig,
 *   limiter: ReturnType<typeof import('./limiter.mjs').createLimiter>,
 *   version: string,
 *   log: Log,
 * }} AppDeps
 */

/**
 * What runs in one slot (the limiter's `execute`): every item first writes its input (`prepare`); one item is
 * converted on its own, several together by `batchConverter`, and whatever the batch hands back is converted on
 * its own, one after the other.
 * @param {{ converter: Converter, batchConverter?: BatchConverter }} deps
 * @returns {import('./limiter.mjs').Execute}
 */
export function conversionExecutor({ converter, batchConverter }) {
    return async (items, done) => {
        /** @type {Array<{ i: number, job: Job }>} */
        const ready = [];
        await Promise.all(items.map(async (item, i) => {
            try { ready.push({ i, job: await /** @type {{ prepare: () => Promise<Job> }} */ (item).prepare() }); } catch (err) { done(i, err); }
        }));
        ready.sort((a, b) => a.i - b.i);
        let alone = ready;
        if (ready.length > 1 && batchConverter) {
            const left = await batchConverter(ready.map((r) => r.job), (k, err, pdf) => done(ready[k].i, err, pdf))
                .catch(() => ready.map((_, k) => k));
            alone = left.map((k) => ready[k]);
        }
        for (const { i, job } of alone) {
            try { done(i, null, await converter(job)); } catch (err) { done(i, err); }
        }
    };
}

/**
 * Requests worth having in flight: every slot busy plus room for the batches (src/batch.mjs), but no more than
 * the queue holds when every slot is still busy with a process whose files were all answered.
 * @param {{ concurrency: number, queueMax: number, batchMax: number }} c
 */
export const intakeOf = (c) => Math.max(c.concurrency, Math.min(c.queueMax, c.concurrency * c.batchMax));

const digest = (/** @type {string} */ s) => crypto.createHash('sha256').update(s).digest();

/** True when the request carries the configured key (or none is configured). */
export function authorised(/** @type {string} */ apiKey, /** @type {string | undefined} */ header) {
    if (!apiKey) return true;
    const value = header ?? '';
    const given = value.startsWith('Bearer ') ? value.slice(7).trim() : '';
    return crypto.timingSafeEqual(digest(given), digest(apiKey));
}

/** Counts bytes through and fails past `max`. @param {number} max */
function byteCap(max) {
    let seen = 0;
    return new Transform({
        transform(chunk, _enc, done) {
            seen += chunk.length;
            if (seen > max) done(new TooLargeError());
            else done(null, chunk);
        },
    });
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {object} body
 * @param {Record<string, string>} [headers]
 */
function json(res, status, body, headers = {}) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...headers });
    res.end(text);
}

/** Answer before the body was read: the connection closes, so the unread body cannot stall it. */
function refuse(/** @type {import('node:http').IncomingMessage} */ req, /** @type {import('node:http').ServerResponse} */ res,
    /** @type {number} */ status, /** @type {string} */ code, /** @type {Record<string, string>} */ headers = {}) {
    json(res, status, { error: code }, { Connection: 'close', ...headers });
    req.resume();
}

/** The PDF at `file`, checked: within the size cap and starting with %PDF-. */
async function checkedPdf(/** @type {string} */ file, /** @type {number} */ maxBytes) {
    const { size } = await fsp.stat(file);
    if (size > maxBytes) throw new ConversionFailedError(`the PDF is larger than ${maxBytes} bytes`);
    const handle = await fsp.open(file, 'r');
    try {
        const head = Buffer.alloc(5);
        await handle.read(head, 0, 5, 0);
        if (head.toString('latin1') !== '%PDF-') throw new ConversionFailedError('the output is not a PDF');
    } finally {
        await handle.close();
    }
    return size;
}

/** @param {AppDeps} deps */
export function createApp({ config, limiter, version, log }) {
    /**
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {string} format
     */
    async function convert(req, res, format) {
        const priority = priorityOf(req.headers['x-office-priority']);
        const declared = Number(req.headers['content-length']);
        const group = batchGroupOf(format, declared);
        const started = Date.now();
        const jobDir = await fsp.mkdtemp(path.join(config.workDir, 'office-job-'));
        const inputPath = path.join(jobDir, `input.${format}`);
        const cleanup = () => { fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {}); };
        const prepare = async () => {
            await pipeline(req, byteCap(config.maxInputBytes), fs.createWriteStream(inputPath));
            return { jobDir, inputPath, format };
        };
        try {
            const pdf = /** @type {string} */ (await limiter.run({ prepare }, { priority, group }));
            const size = await checkedPdf(pdf, config.maxOutputBytes);
            const inputBytes = (await fsp.stat(inputPath)).size;
            log.info('converted', { format, priority, inputBytes, pdfBytes: size, ms: Date.now() - started });
            res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': size, 'X-Converter-Version': version });
            res.on('close', cleanup);
            fs.createReadStream(pdf).on('error', () => res.destroy()).pipe(res);
        } catch (err) {
            cleanup();
            answerError(req, res, err, format, started);
        }
    }

    /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {unknown} err @param {string} format @param {number} started */
    function answerError(req, res, err, format, started) {
        if (res.headersSent) { res.destroy(); return; }
        if (err instanceof BusyError) return refuse(req, res, 429, 'busy', { 'Retry-After': '2' });
        if (err instanceof TooLargeError) return refuse(req, res, 413, 'too_large');
        const ms = Date.now() - started;
        if (err instanceof ConversionTimeoutError) {
            log.warn('conversion timed out', { format, ms });
            return json(res, 504, { error: 'timeout' });
        }
        if (err instanceof ConversionFailedError) {
            log.warn('conversion failed', { format, ms, reason: err.message });
            return json(res, 422, { error: 'conversion_failed' });
        }
        log.warn('conversion error', { format, ms, reason: err instanceof Error ? err.message : String(err) });
        return json(res, 500, { error: 'internal' });
    }

    /**
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     */
    return function handle(req, res) {
        const url = new URL(req.url ?? '/', 'http://office-render');
        if (url.pathname === '/health') {
            if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(req, res, 405, 'method_not_allowed');
            return json(res, 200, { status: 'ok', version, active: limiter.active, queued: limiter.queued, concurrency: config.concurrency, intake: intakeOf(config) });
        }
        if (url.pathname !== '/convert') return refuse(req, res, 404, 'not_found');
        if (req.method !== 'POST') return refuse(req, res, 405, 'method_not_allowed');
        if (!authorised(config.apiKey, req.headers.authorization)) return refuse(req, res, 401, 'unauthorised');
        const format = normaliseFormat(url.searchParams.get('format') ?? req.headers['x-office-format']);
        if (!format) return refuse(req, res, 415, 'unsupported_format');
        const declared = Number(req.headers['content-length']);
        if (Number.isFinite(declared) && declared > config.maxInputBytes) return refuse(req, res, 413, 'too_large');
        convert(req, res, format).catch((err) => answerError(req, res, err, format, Date.now()));
    };
}
