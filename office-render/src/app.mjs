// @ts-check
/**
 * The HTTP wrapper around the converter (node:http, no framework).
 *
 *   GET  /health                       200 { status, version, active, queued }
 *   POST /convert?format=docx          body = the file; 200 application/pdf
 *        (or the header X-Office-Format)
 *
 * Refusals: 401 a key is configured and the request does not carry it; 413 the file is larger than
 * OFFICE_RENDER_MAX_INPUT_BYTES; 415 a format it does not convert; 429 every slot and queue place is taken
 * (Retry-After); 422 LibreOffice could not convert the file, or its output is not a PDF or too large; 504 the
 * conversion ran past OFFICE_RENDER_TIMEOUT_MS.
 *
 * The file is written to a job directory of its own only once a slot is free, and the directory is deleted when
 * the answer has been sent (or the caller went away). The PDF is accepted only when it starts with `%PDF-`.
 * Nothing about a file (name, content) is logged: only its format, size and how long it took.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { normaliseFormat } from './formats.mjs';
import { BusyError } from './limiter.mjs';
import { ConversionFailedError, ConversionTimeoutError } from './soffice.mjs';

class TooLargeError extends Error {}

/**
 * @typedef {(job: { jobDir: string, inputPath: string, format: string }) => Promise<string>} Converter
 * @typedef {{ info: (msg: string, fields?: object) => void, warn: (msg: string, fields?: object) => void }} Log
 * @typedef {{
 *   config: import('./config.mjs').RenderConfig,
 *   converter: Converter,
 *   limiter: ReturnType<typeof import('./limiter.mjs').createLimiter>,
 *   version: string,
 *   log: Log,
 * }} AppDeps
 */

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
export function createApp({ config, converter, limiter, version, log }) {
    /**
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {string} format
     */
    async function convert(req, res, format) {
        const started = Date.now();
        const jobDir = await fsp.mkdtemp(path.join(config.workDir, 'office-job-'));
        const cleanup = () => { fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {}); };
        try {
            const result = await limiter.run(async () => {
                const inputPath = path.join(jobDir, `input.${format}`);
                await pipeline(req, byteCap(config.maxInputBytes), fs.createWriteStream(inputPath));
                const pdf = await converter({ jobDir, inputPath, format });
                const size = await checkedPdf(pdf, config.maxOutputBytes);
                return { pdf, size, inputBytes: (await fsp.stat(inputPath)).size };
            });
            log.info('converted', { format, inputBytes: result.inputBytes, pdfBytes: result.size, ms: Date.now() - started });
            res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': result.size, 'X-Converter-Version': version });
            res.on('close', cleanup);
            fs.createReadStream(result.pdf).on('error', () => res.destroy()).pipe(res);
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
            return json(res, 200, { status: 'ok', version, active: limiter.active, queued: limiter.queued });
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
