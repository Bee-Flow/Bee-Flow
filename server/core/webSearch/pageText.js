// @typecheck strict
'use strict';

/**
 * A fetched web page as text a model reads well: the structure kept (headings,
 * lists, tables as rows), the chrome dropped (menus, scripts, cookie banners),
 * and the facts a citation needs (title, site, date) read from the page's own
 * metadata. Plain CPU work over the HTML; no browser, no model.
 *
 *   decodeHtml(bytes, contentType)       the text of the body, in the charset the
 *                                        page declares (header, byte-order mark or
 *                                        <meta>), UTF-8 when it declares none
 *   pageText(html, { scope, baseUrl })   → { title, description, siteName, published,
 *                                        modified, lang, canonical, image, icon, text }
 *       scope 'main' (web search): the main content only, chosen by the page's own
 *       landmarks (<main>, <article>, role=main) or else by where the paragraphs are;
 *       scope 'full' (read_url): the whole body without menus, banners and scripts.
 *       image: the page's own picture (og:image, else twitter:image), resolved
 *       against `baseUrl` (the page's address); https only, else ''. icon: ./pageIcon.mts.
 *   pageImageOf(html, baseUrl)           that picture alone, from as much of the page as
 *                                        was read (its head is enough)
 *
 * Used by integrations/nodeSearchTools.js (the CPU web search) and
 * integrations/readUrlTools.js through ./pageFetch.js.
 */

const cheerio = require('cheerio');
const { httpsImageUrl } = require('./imageUrl.mts');
const { declaredIcon } = require('./pageIcon.mts');

/** @typedef {import('domhandler').AnyNode} AnyNode */
/** @typedef {import('domhandler').Element} Element */
/** @typedef {ReturnType<typeof cheerio.load>} Doc */

/** Never content. */
const DROP = 'script, style, noscript, template, svg, canvas, iframe, object, embed, button, select, input, textarea, '
    + 'dialog, [hidden], [aria-hidden="true"], [role="dialog"], [role="alertdialog"]';
/** Site chrome: dropped unless it sits inside the content (an article's own header holds its title). */
const CHROME = 'nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [role="search"]';
/** Banners and pop-ups that name themselves. */
const NOISE_WORDS = ['cookie', 'consent', 'gdpr', 'newsletter-popup', 'skip-link', 'skiplink'];
const LANDMARKS = ['main', '[role="main"]', 'article'];
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'figure', 'figcaption', 'blockquote', 'dl', 'dt', 'dd',
    'address', 'details', 'summary', 'hgroup', 'center', 'body', 'html', 'form', 'fieldset', 'legend', 'caption', 'ul', 'ol']);
const MAX_CELL_CHARS = 300;
const MAX_TITLE_CHARS = 300;

// ─── Charset ─────────────────────────────────────────────────────

/**
 * @param {string} label
 * @returns {TextDecoder}
 */
function decoderFor(label) {
    try { return new TextDecoder(label.trim().toLowerCase() || 'utf-8'); } catch (_) { return new TextDecoder('utf-8'); }
}

/**
 * The charset a page declares in its first bytes (<meta charset> or http-equiv).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function sniffMetaCharset(bytes) {
    const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
    const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head);
    return m ? m[1] : '';
}

/**
 * @param {Uint8Array} bytes
 * @param {string | null | undefined} contentType
 * @returns {string}
 */
function decodeHtml(bytes, contentType) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return decoderFor('utf-8').decode(bytes);
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return decoderFor('utf-16le').decode(bytes);
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return decoderFor('utf-16be').decode(bytes);
    const declared = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType || '');
    return decoderFor(declared ? declared[1] : sniffMetaCharset(bytes)).decode(bytes);
}

// ─── Metadata ────────────────────────────────────────────────────

/**
 * An ISO date (YYYY-MM-DD) from a date the page states, or ''.
 * @param {unknown} raw
 */
function isoDate(raw) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return '';
    const t = Date.parse(text);
    if (Number.isNaN(t)) return '';
    const year = new Date(t).getUTCFullYear();
    return year >= 1990 && year <= 2100 ? new Date(t).toISOString().slice(0, 10) : '';
}

/** @param {string} c */
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/**
 * The string value of `"<key>": "<value>"` at the start of `text`, 6 to 40
 * characters, else ''. String operations only: this is page text.
 * @param {string} text @param {string} key
 */
function quotedValueOf(text, key) {
    let i = key.length + 2;
    while (isSpace(text[i] || '')) i++;
    if (text[i] !== ':') return '';
    i++;
    while (isSpace(text[i] || '')) i++;
    if (text[i] !== '"') return '';
    const end = text.indexOf('"', i + 1);
    const value = end === -1 ? '' : text.slice(i + 1, end);
    return value.length >= 6 && value.length <= 40 ? value : '';
}

/**
 * The first date a JSON-LD block of the page names under `key`.
 * @param {Doc} $ @param {string} key
 */
function jsonLdDate($, key) {
    let found = '';
    $('script[type="application/ld+json"]').each((_, el) => {
        if (found) return;
        const raw = $(el).text();
        const at = raw.indexOf(`"${key}"`);
        if (at === -1) return;
        const value = quotedValueOf(raw.slice(at, at + 80), key);
        if (value) found = isoDate(value);
    });
    return found;
}

/**
 * @param {Doc} $ @param {string[]} selectors
 */
function firstMeta($, selectors) {
    for (const sel of selectors) {
        const el = $(sel).first();
        const value = (el.attr('content') || el.attr('datetime') || '').trim();
        if (value) return value;
    }
    return '';
}

/**
 * @param {string} text
 */
function oneLine(text) {
    return text.split(/\s+/).filter(Boolean).join(' ');
}

/**
 * @param {Doc} $ @param {string} [baseUrl]
 */
function metadataOf($, baseUrl) {
    const title = firstMeta($, ['meta[property="og:title"]', 'meta[name="twitter:title"]'])
        || oneLine($('title').first().text()) || oneLine($('h1').first().text());
    return {
        title: oneLine(title).slice(0, MAX_TITLE_CHARS),
        description: oneLine(firstMeta($, ['meta[name="description"]', 'meta[property="og:description"]'])).slice(0, 500),
        siteName: oneLine(firstMeta($, ['meta[property="og:site_name"]', 'meta[name="application-name"]'])).slice(0, 120),
        published: isoDate(firstMeta($, ['meta[property="article:published_time"]', 'meta[name="date"]', 'meta[name="dcterms.date"]',
            'meta[name="DC.date"]', 'meta[itemprop="datePublished"]', 'time[datetime]'])) || jsonLdDate($, 'datePublished'),
        modified: isoDate(firstMeta($, ['meta[property="article:modified_time"]', 'meta[name="last-modified"]', 'meta[itemprop="dateModified"]']))
            || jsonLdDate($, 'dateModified'),
        lang: ($('html').attr('lang') || '').trim().slice(0, 20),
        canonical: ($('link[rel="canonical"]').attr('href') || '').trim().slice(0, 2000),
        image: httpsImageUrl(firstMeta($, ['meta[property="og:image:secure_url"]', 'meta[property="og:image"]', 'meta[property="og:image:url"]',
            'meta[name="twitter:image"]', 'meta[name="twitter:image:src"]', 'meta[property="twitter:image"]']), baseUrl || null),
        icon: declaredIcon($, baseUrl || null),
    };
}

// ─── Cleaning and choosing the content ───────────────────────────

/**
 * Whether an element names itself as a banner or pop-up.
 * @param {Element} el
 */
function isNoise(el) {
    const name = el.name;
    if (name === 'html' || name === 'body' || name === 'main' || name === 'article') return false;
    const label = `${el.attribs?.id || ''} ${el.attribs?.class || ''}`.toLowerCase();
    return label.trim() !== '' && NOISE_WORDS.some((w) => label.includes(w));
}

/**
 * @param {Doc} $
 */
function dropBoilerplate($) {
    $(DROP).remove();
    $('*').filter((_, el) => el.type === 'tag' && isNoise(/** @type {Element} */ (el))).remove();
    $(CHROME).filter((_, el) => $(el).parents(LANDMARKS.join(', ')).length === 0).remove();
}

/**
 * @param {Doc} $ @param {AnyNode} el
 */
function textLength($, el) {
    return oneLine($(el).text()).length;
}

/**
 * The page's own content landmark with the most text, when it holds enough of the page.
 * @param {Doc} $ @param {number} bodyLength
 * @returns {Element | null}
 */
function landmark($, bodyLength) {
    /** @type {Element | null} */
    let best = null;
    let bestLength = 0;
    for (const sel of LANDMARKS) {
        $(sel).each((_, el) => {
            const length = textLength($, el);
            if (length > bestLength && el.type === 'tag') { best = /** @type {Element} */ (el); bestLength = length; }
        });
    }
    return best && bestLength >= 200 && bestLength >= bodyLength * 0.25 ? best : null;
}

/**
 * Without landmarks: the element whose own paragraphs hold the most text.
 * @param {Doc} $ @param {number} bodyLength
 * @returns {Element | null}
 */
function densestBlock($, bodyLength) {
    /** @type {Map<Element, number>} */
    const byParent = new Map();
    $('p, pre, li, td').each((_, el) => {
        const parent = /** @type {Element | null} */ (el.parent && el.parent.type === 'tag' ? el.parent : null);
        if (parent) byParent.set(parent, (byParent.get(parent) || 0) + textLength($, el));
    });
    /** @type {Element | null} */
    let best = null;
    let bestLength = 0;
    for (const [el, length] of byParent) if (length > bestLength) { best = el; bestLength = length; }
    if (!best || bestLength < 500 || bestLength < bodyLength * 0.3) return null;
    // A list's or a table's items are its parent's: take the block around them.
    const lift = new Set(['ul', 'ol', 'tr', 'tbody', 'table']);
    /** @type {Element} */
    let block = best;
    while (lift.has(block.name) && block.parent && block.parent.type === 'tag') block = /** @type {Element} */ (block.parent);
    return block;
}

// ─── Rendering as text ───────────────────────────────────────────

/**
 * @typedef {(el: Element, render: (nodes: AnyNode[]) => string) => string} BlockRenderer
 */

/** @param {string} text */
const squash = (text) => oneLine(text);

/**
 * @param {Element} table
 * @param {(nodes: AnyNode[]) => string} render
 */
function renderTable(table, render) {
    /** @type {string[]} */
    const rows = [];
    /** @param {Element} tr */
    const cellsOf = (tr) => (/** @type {Element[]} */ (tr.children.filter((c) => c.type === 'tag' && (/** @type {Element} */ (c).name === 'td' || /** @type {Element} */ (c).name === 'th'))));
    /** @param {Element} node */
    const walk = (node) => {
        for (const child of node.children) {
            if (child.type !== 'tag') continue;
            const el = /** @type {Element} */ (child);
            if (el.name === 'tr') {
                const cells = cellsOf(el).map((c) => squash(render(c.children)).slice(0, MAX_CELL_CHARS).split('|').join('/'));
                if (cells.some(Boolean)) {
                    rows.push(`| ${cells.join(' | ')} |`);
                    if (rows.length === 1 && cellsOf(el).every((c) => c.name === 'th')) rows.push(`|${' --- |'.repeat(cells.length)}`);
                }
            } else if (el.name !== 'table') {
                walk(el);
            }
        }
    };
    walk(table);
    return rows.length ? `\n\n${rows.join('\n')}\n\n` : '';
}

/**
 * The text of an element as written (whitespace kept), for <pre>.
 * @param {AnyNode} node
 * @returns {string}
 */
function rawText(node) {
    if (node.type === 'text') return /** @type {import('domhandler').Text} */ (node).data;
    if (node.type !== 'tag') return '';
    const el = /** @type {Element} */ (node);
    return el.name === 'br' ? '\n' : el.children.map(rawText).join('');
}

/** @type {Record<string, BlockRenderer>} */
const RENDERERS = {
    br: () => '\n',
    hr: () => '\n\n',
    li: (el, render) => {
        const parent = /** @type {Element | null} */ (el.parent && el.parent.type === 'tag' ? el.parent : null);
        const marker = parent && parent.name === 'ol' ? `${parent.children.filter((c) => c.type === 'tag').indexOf(el) + 1}.` : '-';
        const body = render(el.children).trim().split('\n').filter((l) => l.trim()).join('\n  ');
        return body ? `\n${marker} ${body}` : '';
    },
    pre: (el) => {
        const body = rawText(el).replace(/\n{3,}/g, '\n\n').trimEnd();
        return body ? `\n\n\`\`\`\n${body}\n\`\`\`\n\n` : '';
    },
    table: renderTable,
    img: (el) => {
        const alt = squash(String(el.attribs?.alt || ''));
        return alt.length >= 12 ? ` [image: ${alt.slice(0, 120)}] ` : '';
    },
};
for (let level = 1; level <= 6; level += 1) {
    RENDERERS[`h${level}`] = (el, render) => {
        const body = squash(render(el.children));
        return body ? `\n\n${'#'.repeat(level)} ${body}\n\n` : '';
    };
}

/**
 * @param {AnyNode[]} nodes
 * @returns {string}
 */
function renderNodes(nodes) {
    let out = '';
    for (const node of nodes) {
        if (node.type === 'text') {
            out += /** @type {import('domhandler').Text} */ (node).data.replace(/\s+/g, ' ');
        } else if (node.type === 'tag') {
            const el = /** @type {Element} */ (node);
            const renderer = RENDERERS[el.name];
            if (renderer) out += renderer(el, renderNodes);
            else if (BLOCK.has(el.name)) out += `\n\n${renderNodes(el.children)}\n\n`;
            else out += renderNodes(el.children);
        }
    }
    return out;
}

/**
 * Spaces squeezed and blank lines limited, except inside a code block.
 * @param {string} raw
 */
function tidy(raw) {
    let inFence = false;
    /** @type {string[]} */
    const lines = [];
    for (const line of raw.split('\n')) {
        if (line.startsWith('```')) inFence = !inFence;
        if (inFence || line.startsWith('```')) { lines.push(line); continue; }
        // Indentation of two or more spaces is a nested list item: kept. Other runs of spaces squeezed.
        let indent = 0;
        while (line[indent] === ' ') indent += 1;
        const rest = line.slice(indent).replace(/[ \t]+/g, ' ').trimEnd();
        lines.push(rest && indent >= 2 ? `${' '.repeat(indent)}${rest}` : rest);
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * @param {string} html
 * @param {{ scope?: 'main' | 'full', baseUrl?: string }} [opts]
 */
function pageText(html, { scope = 'main', baseUrl = '' } = {}) {
    const $ = cheerio.load(html || '');
    const meta = metadataOf($, baseUrl);
    dropBoilerplate($);
    const body = $('body').get(0) || $.root().get(0);
    /** @type {AnyNode | null} */
    let root = body || null;
    if (scope === 'main' && body) {
        const bodyLength = textLength($, body);
        root = landmark($, bodyLength) || densestBlock($, bodyLength) || body;
    }
    const nodes = !root ? [] : root === body ? /** @type {Element} */ (root).children : [root];
    const text = tidy(renderNodes(nodes));
    return { ...meta, text };
}

/**
 * The page's own picture (og:image, else twitter:image), from as much of the page as was read: the head is enough.
 * @param {string} html @param {string} baseUrl
 * @returns {string}
 */
function pageImageOf(html, baseUrl) {
    return metadataOf(cheerio.load(html || ''), baseUrl).image;
}

module.exports = {
    decodeHtml,
    pageText,
    pageImageOf,
    _internals: { isoDate, quotedValueOf, sniffMetaCharset, landmark, densestBlock, renderNodes, tidy },
};
