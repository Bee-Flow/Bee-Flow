// @typecheck strict
/**
 * read_url: read the full text of ONE web page the user pasted.
 *
 * agent_search answers from summaries and snippets, so a paragraph deep in a long
 * page (a regulation, a standard) never reaches the model. browse_web needs a
 * browser backend and cuts its answer at 8000 characters. read_url is the
 * light middle: a plain GET through the SSRF-guarded fetch, the page cleaned to
 * text, up to ~60k characters back, or with `find` the passages around each hit.
 *
 * The page goes through core/webSearch/pageFetch.js (the same reader the CPU web
 * search uses): its text with headings, lists and tables kept and menus, banners
 * and scripts dropped, in the charset the page declares, plus its publication
 * date; a PDF is read as text.
 *
 * Pure HTTP, no JavaScript rendering: a page that only exists after scripts ran
 * comes back thin, and the result says so, which is the model's cue to use browse_web.
 */

'use strict';

const { fetchPageText, PAGE_FETCH_TIMEOUT_MS } = require('../core/webSearch/pageFetch');
const { failedPages } = require('../core/webSearch/failedPages.mts');
const { findPassages } = require('../utils/textPassages');

const MAX_TEXT_CHARS = 60000;
const MAX_FIND_LENGTH = 200;

const READ_URL_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'read_url',
            description: `Read the full text of one web page by URL (plain HTTP fetch, no browser). Use it whenever the user's message contains a URL, BEFORE answering, and do not answer from search snippets instead.

For a long page (a regulation, a standard, a manual) pass \`find\` with the article, paragraph number or phrase you need (for example "38A"): you then get the passages around every hit instead of only the start of the page.

It also reads a PDF by URL (its text). The answer carries the page's title and, when the page states it, its publication date. Several pages: call read_url for each of them in the same message; they are read at the same time.

Limits: no JavaScript rendering, no logins or clicks. For interactive or JS-only pages use browse_web. To DISCOVER pages when you have no URL, use agent_search.`,
            parameters: {
                type: 'object',
                properties: {
                    url: {
                        type: 'string',
                        description: 'Absolute http(s) URL of the page to read.',
                    },
                    find: {
                        type: 'string',
                        description: 'Optional text to look for (case-insensitive), e.g. a paragraph number "38A" or a phrase. Returns the passages around each hit.',
                    },
                },
                required: ['url'],
            },
        },
    },
];

/** @param {unknown} toolName */
function isReadUrlTool(toolName) {
    return toolName === 'read_url';
}

/** @param {string} message */
function err(message) {
    return JSON.stringify({ error: message });
}

/**
 * The URL to read, or the refusal for one that cannot be read.
 * @param {{url?: string}} args
 * @returns {{ parsed: URL } | { error: string }}
 */
function targetOf(args) {
    const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
    if (!rawUrl) return { error: err('url is required.') };
    let parsed;
    try { parsed = new URL(rawUrl); } catch (_) { return { error: err('url is not a valid absolute URL.') }; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { error: err('Only http and https URLs can be read.') };
    return { parsed };
}

/**
 * What the model reads about a page that could not be read.
 * @param {import('../core/webSearch/pageFetch').PageFailure} failure
 */
function failureText(failure) {
    switch (failure.reason) {
        case 'private': return 'Refused: this address is private or internal and cannot be read.';
        case 'timeout': return `The page did not respond within ${PAGE_FETCH_TIMEOUT_MS / 1000} seconds.`;
        case 'http': return `The page answered HTTP ${failure.status}. If it needs a login or JavaScript, try browse_web.`;
        case 'type': return `Content type "${failure.contentType || 'unknown'}" cannot be read as text by read_url (only web pages, plain text and PDFs can).`;
        case 'too_large': return `The PDF is too large to read (${failure.detail}).`;
        case 'not_pdf': return 'The address announced a PDF but did not return one.';
        case 'read': return `Reading the page failed: ${failure.detail || 'stream error'}.`;
        default: return `Could not fetch the page: ${failure.detail || 'network error'}.`;
    }
}

/** Added to the failure of a page that is not fetched again (core/webSearch/failedPages.mts). */
const NOT_TRIED_AGAIN = ' This page did not answer a moment ago and was not tried again: use another source.';

/**
 * @typedef {{ url: string, title: string, totalChars: number, kind?: string, published?: string, find?: string, totalMatches?: number,
 *   matches?: ReturnType<typeof findPassages>['passages'], passagesOmitted?: number, truncated?: boolean,
 *   note?: string, text?: string }} ReadUrlAnswer
 */

/**
 * The passages around `find`, written onto `out`. True when there were hits
 * (the answer is then complete); false leaves a note and the head follows.
 * @param {ReadUrlAnswer} out @param {string} text @param {string} find @param {boolean} capped
 */
function withPassages(out, text, find, capped) {
    const { totalMatches, passages, passagesOmitted } = findPassages(text, find);
    out.find = find;
    out.totalMatches = totalMatches;
    if (totalMatches > 0) {
        out.matches = passages;
        if (passagesOmitted) out.passagesOmitted = passagesOmitted;
        out.truncated = capped;
        if (capped) out.note = 'The page was larger than the 1.5 MB read limit; hits beyond it are not included.';
        return true;
    }
    out.note = `No hits for "${find}" in the page text; the start of the page follows instead.`;
    return false;
}

/**
 * The head of the text, with a note when it was cut or is suspiciously short.
 * @param {ReadUrlAnswer} out @param {string} text @param {boolean} capped
 */
function withHead(out, text, capped) {
    const totalChars = text.length;
    out.truncated = capped || totalChars > MAX_TEXT_CHARS;
    out.text = text.slice(0, MAX_TEXT_CHARS);
    if (out.truncated) {
        out.note = (out.note ? out.note + ' ' : '') + `Text cut at ${MAX_TEXT_CHARS} characters of ${totalChars}${capped ? ' (the page itself exceeded the read limit)' : ''}. Call read_url again with \`find\` to reach a specific part.`;
    }
    if (totalChars < 200) {
        out.note = (out.note ? out.note + ' ' : '') + 'Very little text: the page may be rendered by JavaScript; try browse_web.';
    }
}

/**
 * @param {string} toolName
 * @param {{url?: string, find?: string}} args
 * @param {{fetchImpl?: import('../core/webSearch/pageFetch').PageFetch, readPdfText?: (bytes: Buffer, url: string) => Promise<string>,
 *   failedPages?: import('../core/webSearch/failedPages.mts').FailedPages, member?: string | null}} [opts] test seams: fetchImpl defaults to the SSRF-guarded
 *   safeFetch, readPdfText to pdfjs, failedPages to the server's memo of pages that did not answer; `member` is who asks
 *   (that memo is per member, and without one nothing is remembered)
 * @returns {Promise<string>} JSON string
 */
async function executeReadUrlTool(toolName, args = {}, opts = {}) {
    if (!isReadUrlTool(toolName)) return err(`Unknown tool: ${toolName}`);
    const target = targetOf(args);
    if ('error' in target) return target.error;
    const { parsed } = target;
    const find = typeof args.find === 'string' ? args.find.trim().slice(0, MAX_FIND_LENGTH) : '';

    // A page that did not answer a moment ago is not waited for again: the same failure, at once.
    const memo = opts.failedPages || failedPages;
    const member = typeof opts.member === 'string' ? opts.member : '';
    const failedBefore = memo.recall(member, parsed.href);
    if (failedBefore) return err(failureText(failedBefore) + NOT_TRIED_AGAIN);

    const page = await fetchPageText(parsed.href, {
        scope: 'full',
        fetchImpl: opts.fetchImpl,
        readPdfText: opts.readPdfText,
    });
    if (!page.ok) {
        memo.remember(member, parsed.href, page);
        return err(failureText(page));
    }
    const { text, capped } = page;

    /** @type {ReadUrlAnswer} */
    const out = { url: page.url, title: page.title, totalChars: text.length };
    if (page.kind === 'pdf') out.kind = 'pdf';
    if (page.published) out.published = page.published;
    if (find && withPassages(out, text, find, capped)) return JSON.stringify(out);
    withHead(out, text, capped);
    return JSON.stringify(out);
}

module.exports = {
    READ_URL_TOOLS,
    isReadUrlTool,
    executeReadUrlTool,
    findPassages,
    MAX_TEXT_CHARS,
};
