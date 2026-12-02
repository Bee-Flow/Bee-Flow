// @typecheck strict
/**
 * Find-and-replace over a text slot, for tools an LLM drives.
 *
 * Extracted verbatim from integrations/webpageDocTools.js when Documents needed
 * the same thing. Editing a slot by substring rather than rewriting it whole is
 * not a nicety: a full rewrite costs the whole file in output tokens every time,
 * and — the part that actually bites — it silently discards whatever the human
 * changed by hand since the model last read it. Documents make that worse than
 * webpages ever did, because a document is something people hand-edit WHILE the
 * assistant is working on it.
 *
 * THE MATCHING LADDER, in order, and each rung earns its place:
 *
 *   1. Verbatim, exactly one hit          → replace it.
 *   2. Verbatim, several hits             → REFUSE, listing the line numbers,
 *                                           unless the caller said replaceAll.
 *                                           Guessing which one was meant is how
 *                                           you change the wrong invoice line.
 *   3. Whitespace-normalised, one hit     → replace it. A model that copied a
 *                                           snippet out of a previous message
 *                                           has usually collapsed the newlines,
 *                                           and failing on that is a retry loop
 *                                           with no new information in it.
 *   4. Nothing                            → a diff-style hint showing the
 *                                           nearest thing, so the retry has
 *                                           something to go on.
 *
 * Every function here is pure: text in, text out, no I/O and no opinion about
 * what the slot is called. The caller supplies the vocabulary (`label`,
 * `readHint`) so the same engine can say "index.html" to one tool and "the
 * document body" to another.
 */

/**
 * Replace `str[start..end)` with `insert`.
 * @param {string} str
 * @param {number} start
 * @param {string} insert
 * @param {number} end
 */
function spliceAt(str, start, end, insert) {
    return str.slice(0, start) + insert + str.slice(end);
}

/**
 * @param {string} s
 * @param {number} n
 */
function truncate(s, n) {
    if (typeof s !== 'string') return '';
    return s.length > n ? s.slice(0, n) + '…' : s;
}

/**
 * @param {string} s
 */
function normalizeWhitespace(s) {
    return (s || '').replace(/\s+/g, ' ').trim();
}

/** Characters CSS does not need a space beside: `.a{b:c;d:e}` and `.a { b: c; d: e }` are the same rule. */
const CSS_PUNCTUATION = new Set(['{', '}', ':', ';', ',']);

/**
 * The text with every run of whitespace as one space (none beside CSS punctuation when `css`), trimmed,
 * and for each kept character the offset it came from in `text`.
 * @param {string} text
 * @param {boolean} css
 */
function squash(text, css) {
    let out = '';
    /** @type {number[]} */
    const map = [];
    let spaceAt = -1;
    for (let i = 0; i < text.length; i++) {
        const c = /** @type {string} */ (text[i]);
        if (c.trim() === '') { if (out && spaceAt < 0) spaceAt = i; continue; }
        const tight = css && (CSS_PUNCTUATION.has(c) || CSS_PUNCTUATION.has(out.slice(-1)));
        if (spaceAt >= 0 && !tight) { out += ' '; map.push(spaceAt); }
        spaceAt = -1;
        out += c; map.push(i);
    }
    return { text: out, map };
}

/**
 * Find every occurrence of `needle` in `haystack`. Returns an array of
 * `{ start, end, line }`. Empty needle returns []. Overlap is not supported —
 * advances by needle.length after each hit.
 * @param {string} haystack
 * @param {string} needle
 */
function findAllOccurrences(haystack, needle) {
    /** @type {{ start: number; end: number; line: number; }[]} */
    const out = [];
    if (!needle) return out;
    let i = 0;
    while (true) {
        const idx = haystack.indexOf(needle, i);
        if (idx < 0) break;
        out.push({ start: idx, end: idx + needle.length, line: lineNumberForOffset(haystack, idx) });
        i = idx + needle.length;
    }
    return out;
}

/**
 * @param {string} text
 * @param {number} offset
 */
function lineNumberForOffset(text, offset) {
    let line = 1;
    for (let i = 0; i < offset && i < text.length; i++) {
        if (text.charCodeAt(i) === 10 /* \n */) line++;
    }
    return line;
}

/**
 * Locate the byte-range in `original` whose squashed form (see `squash`) matches the squashed form of
 * `needle`. Returns { start, end } or null.
 *
 * Used as a fallback when the snippet exists in the file modulo whitespace
 * differences (e.g. the model passed copy-pasted text with collapsed
 * whitespace, but the file has the same characters separated by newlines).
 * With `css`, whitespace beside `{ } : ; ,` does not count either.
 * @param {string} original
 * @param {string} needle
 * @param {boolean} [css]
 */
function locateOriginalRange(original, needle, css = false) {
    const want = squash(needle, css).text;
    if (!want) return null;
    const have = squash(original, css);
    const hit = have.text.indexOf(want);
    if (hit < 0) return null;
    const last = hit + want.length - 1;
    return { start: /** @type {number} */ (have.map[hit]), end: /** @type {number} */ (have.map[last]) + 1 };
}

/**
 * The words of a text, lower case: runs of letters, digits, `-` and `_`.
 * @param {string} text
 * @returns {Set<string>}
 */
function wordsOf(text) {
    const words = new Set();
    let word = '';
    for (const c of text.toLowerCase()) {
        const part = c === '-' || c === '_' || /[\p{L}\p{N}]/u.test(c);
        if (part) { word += c; continue; }
        if (word) words.add(word);
        word = '';
    }
    if (word) words.add(word);
    return words;
}

/** A line longer than this is cut after each `}` so a minified stylesheet still has pieces to compare. */
const LONG_LINE = 300;
/** A block opened on the nearest line is shown up to its closing line, at most this many lines. */
const BLOCK_LINES = 8;
const MAX_LINES = 20000;
/** How alike (0..1) a line must be to the searched words before it counts as the nearest. */
const NEAR_SHARE = 0.4;

/**
 * The lines of `text`; a long line is cut after each `}`. `line` is the 1-based line number.
 * @param {string} text
 */
function linesOf(text) {
    /** @type {{ line: number, text: string }[]} */
    const rows = [];
    text.split('\n', MAX_LINES).forEach((line, i) => {
        if (line.length <= LONG_LINE) rows.push({ line: i + 1, text: line });
        else for (const part of line.split('}')) rows.push({ line: i + 1, text: part + '}' });
    });
    return rows;
}

/** Opening minus closing braces of a text. */
const depthOf = (/** @type {string} */ text) => text.split('{').length - text.split('}').length;

/**
 * The line of `current` most like `findText` (shared words, as a Dice share), and, when that line opens a block,
 * the block up to its closing line. Null when nothing is alike enough.
 * @param {string} current
 * @param {string} findText
 */
function nearestPiece(current, findText) {
    const wanted = wordsOf(findText);
    if (wanted.size === 0) return null;
    const rows = linesOf(current);
    let best = -1;
    let bestShare = 0;
    rows.forEach((row, i) => {
        const have = wordsOf(row.text);
        let shared = 0;
        for (const w of wanted) if (have.has(w)) shared++;
        const share = (2 * shared) / (wanted.size + have.size || 1);
        if (share > bestShare) { best = i; bestShare = share; }
    });
    if (best < 0 || bestShare < NEAR_SHARE) return null;
    let text = /** @type {{ text: string }} */ (rows[best]).text;
    for (let n = 1; depthOf(text) > 0 && n < BLOCK_LINES && best + n < rows.length; n++) text += '\n' + /** @type {{ text: string }} */ (rows[best + n]).text;
    return { line: /** @type {{ line: number }} */ (rows[best]).line, text };
}

/**
 * When the snippet doesn't match, say what was searched and show the nearest thing in the slot, so the
 * model can correct find_text in one step instead of searching blind.
 *
 * @param {string} current  the slot's text
 * @param {string} findText what the model looked for
 * @param {string} readHint what to tell it to call to see the real content
 */
function buildNearestMatchHint(current, findText, readHint) {
    if (!normalizeWhitespace(findText)) return ` ${readHint} first to see the exact current content, then retry.`;
    const near = nearestPiece(current, findText);
    if (!near) return ` Searched for: "${truncate(findText.replace(/\n/g, '⏎'), 160)}". No similar snippet found. ${readHint} and copy the exact text into find_text.`;
    return ` The closest match is at line ${near.line}. Diff:\n- ${truncate(findText.replace(/\n/g, '⏎'), 160)}\n+ ${truncate(near.text.trim().replace(/\n/g, '⏎'), 240)}\nUse the "+" line (or the part of it you mean) verbatim as your next find_text.`;
}

/**
 * Run the whole ladder. Returns `{ content, message }` on success or
 * `{ error }` — never throws, because every one of these outcomes is something
 * the model should read and act on rather than a crash.
 *
 * @param {string} current            the slot's current text
 * @param {{ findText: string, replaceText?: string, replaceAll?: boolean, label: string,
 *   readHint: string, css?: boolean }} opts
 *   `replaceText`: '' deletes; `label`: what to call the slot in messages; `readHint`: e.g. 'Call
 *   document_read({ documentId })'; `css`: the slot is a stylesheet (whitespace beside `{ } : ; ,` is no difference)
 */
function applyFindReplace(current, { findText, replaceText = '', replaceAll = false, label, readHint, css = false }) {
    if (!findText) return { error: 'find_text is required.' };
    if (!current) {
        return { error: `${label} is empty — there is nothing to replace. Write it first.` };
    }

    const occurrences = findAllOccurrences(current, findText);

    if (occurrences.length === 1) {
        return {
            content: spliceAt(current, occurrences[0].start, occurrences[0].end, replaceText),
            message: replaceText
                ? `${label} updated (1 replacement at line ${occurrences[0].line}).`
                : `${label}: text removed at line ${occurrences[0].line}.`,
        };
    }

    if (occurrences.length >= 2) {
        if (!replaceAll) {
            const lines = occurrences.map(o => o.line);
            return {
                error: `find_text matches ${occurrences.length} places in ${label} (lines ${lines.join(', ')}). `
                    + 'Either narrow find_text so it matches exactly once, or set replace_all: true to replace every occurrence.',
            };
        }
        // Walk back-to-front so byte offsets stay valid as we splice.
        let next = current;
        for (let i = occurrences.length - 1; i >= 0; i--) {
            next = spliceAt(next, occurrences[i].start, occurrences[i].end, replaceText);
        }
        return {
            content: next,
            message: `${label} updated (${occurrences.length} replacements, lines ${occurrences.map(o => o.line).join(', ')}).`,
        };
    }

    // Whitespace-normalised fallback. Single replacement only: the normalised
    // mapping is order-dependent, so replace_all here would be ambiguous.
    const range = locateOriginalRange(current, findText, css);
    if (range) {
        const line = lineNumberForOffset(current, range.start);
        return {
            content: spliceAt(current, range.start, range.end, replaceText),
            message: replaceText
                ? `${label} updated at line ${line} (whitespace-normalized match).`
                : `${label}: text removed at line ${line} (whitespace-normalized match).`,
        };
    }

    return {
        error: `Could not find the find_text snippet in ${label}.${buildNearestMatchHint(current, findText, readHint)}`,
    };
}

module.exports = {
    applyFindReplace,
    spliceAt,
    truncate,
    normalizeWhitespace,
    findAllOccurrences,
    lineNumberForOffset,
    locateOriginalRange,
    buildNearestMatchHint,
    nearestPiece,
};
