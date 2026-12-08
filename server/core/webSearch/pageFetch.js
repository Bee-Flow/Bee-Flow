// @typecheck strict
'use strict';

/**
 * One web page fetched for its text. A plain GET through the SSRF-guarded
 * safeFetch (every redirect hop re-checked at connect time), the body read up
 * to a cap, then turned into text: HTML through ./pageText.js, plain text and
 * JSON as they are, a PDF through pdfjs (core/documents/pdfExtractor). No
 * browser and no model, so it runs on any CPU-only install.
 *
 *   fetchPageText(url, { scope, userAgent, timeoutMs, signal, byteCap, pdfByteCap, fetchImpl, readPdfText })
 *     signal: the caller's own end (web search stops waiting at its deadline), on top of the time-out
 *     byteCap / pdfByteCap: smaller caps for a web search (read_url keeps the defaults)
 *     → { ok: true, url, status, kind: 'html' | 'text' | 'pdf', capped, text,
 *         title, description, siteName, published, modified, lang, canonical, image, icon }
 *     image: the page's og:image / twitter:image, absolute and https, else ''; icon: the icon it declares, likewise
 *     | { ok: false, reason, status?, contentType?, detail? }
 *   reason: 'private' | 'timeout' | 'network' | 'http' | 'type' | 'too_large' | 'not_pdf' | 'read'
 *
 * The caller words the failure: read_url tells the model what to try next,
 * web search falls back to the result's snippet.
 */

const { safeFetch, isPrivateAddressError } = require('../../utils/ssrfGuard');
const { bestEffort } = require('../../utils/bestEffort');
const { decodeHtml, pageText } = require('./pageText');

const PAGE_FETCH_TIMEOUT_MS = 12000;
/** HTML and text: read this much, the rest is cut (the answer says so). */
const PAGE_BYTE_CAP = 1_500_000;
/** A PDF is read whole or not at all: a cut PDF cannot be parsed. */
const PDF_BYTE_CAP = 20 * 1024 * 1024;

/**
 * @typedef {{ ok: true, url: string, status: number, kind: 'html' | 'text' | 'pdf', capped: boolean, text: string,
 *   title: string, description: string, siteName: string, published: string, modified: string, lang: string, canonical: string, image: string, icon: string }} PageDocument
 * @typedef {{ ok: false, reason: 'private' | 'timeout' | 'network' | 'http' | 'type' | 'too_large' | 'not_pdf' | 'read',
 *   status?: number, contentType?: string, detail?: string }} PageFailure
 * @typedef {(url: string, init: Record<string, unknown>) => Promise<Response>} PageFetch
 * @typedef {{ scope?: 'main' | 'full', userAgent?: string, timeoutMs?: number, signal?: AbortSignal,
 *   byteCap?: number, pdfByteCap?: number, fetchImpl?: PageFetch,
 *   readPdfText?: (bytes: Buffer, url: string) => Promise<string> }} FetchOptions
 */

/**
 * What the body is, by its declared type (and, for a download without a
 * useful type, by the address).
 * @param {string} contentType @param {string} url
 * @returns {'html' | 'text' | 'pdf' | null}
 */
function kindOf(contentType, url) {
    if (contentType.includes('pdf')) return 'pdf';
    if (contentType.includes('html') || contentType.includes('xhtml')) return 'html';
    if (contentType.startsWith('text/') || contentType.includes('json')) return 'text';
    let path = '';
    try { path = new URL(url).pathname.toLowerCase(); } catch (_) { path = ''; }
    if ((contentType === '' || contentType.includes('octet-stream')) && path.endsWith('.pdf')) return 'pdf';
    if (contentType === '') return 'html';
    return null;
}

/**
 * Read the body up to `cap` bytes.
 * @param {Response} res @param {number} cap
 * @returns {Promise<{ bytes: Buffer, capped: boolean }>}
 */
async function readCapped(res, cap) {
    const reader = res.body?.getReader();
    if (!reader) return { bytes: Buffer.alloc(0), capped: false };
    /** @type {Buffer[]} */
    const chunks = [];
    let total = 0;
    let capped = false;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        total += value.byteLength;
        if (total >= cap) {
            capped = true;
            try { await reader.cancel(); } catch (err) { bestEffort('core/webSearch/pageFetch:cancel', err); }
            break;
        }
    }
    const bytes = Buffer.concat(chunks);
    return { bytes: bytes.length > cap ? bytes.subarray(0, cap) : bytes, capped };
}

/**
 * @param {string} url
 */
function nameFromUrl(url) {
    try {
        const leaf = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
        return decodeURIComponent(leaf).slice(0, 200);
    } catch (_) {
        return '';
    }
}

const NO_META = { title: '', description: '', siteName: '', published: '', modified: '', lang: '', canonical: '', image: '', icon: '' };

/**
 * The parse, given up when the caller's signal ends first (pdfjs cannot be
 * stopped, but nobody waits for it any more).
 * @param {Promise<string>} parse @param {AbortSignal | undefined} signal
 * @returns {Promise<string>}
 */
function parseUntil(parse, signal) {
    if (!signal) return parse;
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        parse.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}

/**
 * @param {Response} res @param {string} url @param {(bytes: Buffer, url: string) => Promise<string>} readPdfText
 * @param {{ cap: number, signal?: AbortSignal }} limits
 * @returns {Promise<PageDocument | PageFailure>}
 */
async function pdfDocument(res, url, readPdfText, { cap, signal }) {
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > cap) return { ok: false, reason: 'too_large', detail: `${Math.round(declared / 1e6)} MB` };
    const { bytes, capped } = await readCapped(res, cap + 1);
    if (capped) return { ok: false, reason: 'too_large', detail: `more than ${Math.round(cap / 1e6)} MB` };
    if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, reason: 'not_pdf' };
    const text = String(await parseUntil(readPdfText(bytes, url), signal) || '').replace(/\n{3,}/g, '\n\n').trim();
    return { ok: true, url, status: res.status, kind: 'pdf', capped: false, text, ...NO_META, title: nameFromUrl(url) };
}

/**
 * A thrown fetch or read as the failure it means.
 * @param {unknown} e @param {number} timeoutMs @param {'network' | 'read'} otherwise
 * @returns {PageFailure}
 */
function failureOf(e, timeoutMs, otherwise) {
    const err = /** @type {Error & { cause?: { code?: string } }} */ (e);
    if (isPrivateAddressError(err)) return { ok: false, reason: 'private' };
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { ok: false, reason: 'timeout', detail: `${timeoutMs / 1000}` };
    return { ok: false, reason: otherwise, detail: err?.cause?.code || err?.message || `${otherwise} error` };
}

/**
 * @param {string} url @param {FetchOptions} opts @param {number} timeoutMs
 * @returns {Promise<{ res: Response } | PageFailure>}
 */
async function requestPage(url, opts, timeoutMs) {
    const fetchImpl = opts.fetchImpl || /** @type {PageFetch} */ (/** @type {unknown} */ (safeFetch));
    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            headers: {
                'User-Agent': opts.userAgent || 'Mozilla/5.0 (compatible; BeeFlowReadBot/1.0; +https://beeflow.nl)',
                Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/pdf;q=0.8,*/*;q=0.5',
                'Accept-Language': 'nl,en;q=0.8,*;q=0.5',
            },
            redirect: 'follow',
            signal: opts.signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal]) : AbortSignal.timeout(timeoutMs),
        });
        return res.ok ? { res } : { ok: false, reason: 'http', status: res.status };
    } catch (e) {
        return failureOf(e, timeoutMs, 'network');
    }
}

/**
 * @param {Response} res @param {string} finalUrl @param {'html' | 'text' | 'pdf'} kind @param {string} contentType @param {FetchOptions} opts
 * @returns {Promise<PageDocument | PageFailure>}
 */
async function documentOf(res, finalUrl, kind, contentType, opts) {
    if (kind === 'pdf') {
        const readPdfText = opts.readPdfText || ((bytes, u) => require('../documents/pdfExtractor').extractTextFromPDF(bytes, u));
        return pdfDocument(res, finalUrl, readPdfText, { cap: opts.pdfByteCap || PDF_BYTE_CAP, signal: opts.signal });
    }
    const { bytes, capped } = await readCapped(res, opts.byteCap || PAGE_BYTE_CAP);
    const body = decodeHtml(bytes, contentType);
    if (kind === 'text') return { ok: true, url: finalUrl, status: res.status, kind, capped, text: body.trim(), ...NO_META };
    return { ok: true, url: finalUrl, status: res.status, kind, capped, ...pageText(body, { scope: opts.scope || 'main', baseUrl: finalUrl }) };
}

/**
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @returns {Promise<PageDocument | PageFailure>}
 */
async function fetchPageText(url, opts = {}) {
    const timeoutMs = opts.timeoutMs || PAGE_FETCH_TIMEOUT_MS;
    const got = await requestPage(url, opts, timeoutMs);
    if (!('res' in got)) return got;
    const { res } = got;
    const finalUrl = res.url || url;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const kind = kindOf(contentType, finalUrl);
    if (!kind) return { ok: false, reason: 'type', contentType };
    try {
        return await documentOf(res, finalUrl, kind, contentType, opts);
    } catch (e) {
        return failureOf(e, timeoutMs, 'read');
    }
}

module.exports = {
    fetchPageText,
    PAGE_FETCH_TIMEOUT_MS,
    PAGE_BYTE_CAP,
    PDF_BYTE_CAP,
    _internals: { kindOf, readCapped },
};
