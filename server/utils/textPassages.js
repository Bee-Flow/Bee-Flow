// @typecheck strict
'use strict';

/**
 * The passages of a long text around every hit of a search phrase: read_url's
 * `find` and the browse agent's pw_get_text `find` both answer with these, so
 * a paragraph deep in a long page (a regulation, a standard) reaches the model.
 *
 *   findPassages(text, find) → { totalMatches, passages: [{ offset, hits, text }], passagesOmitted }
 *
 * Case-insensitive plain string search (no regular expression); ~2000
 * characters around each hit, overlapping passages merged, at most MAX_PASSAGES.
 */

const PASSAGE_RADIUS = 1000; // ~2000 characters around each hit
const MAX_PASSAGES = 10;

/**
 * Passages (~2*PASSAGE_RADIUS chars) around each case-insensitive hit, overlapping ones merged.
 * @param {string} text
 * @param {string} find
 */
function findPassages(text, find) {
    const hay = text.toLowerCase();
    const needle = find.toLowerCase();
    const hits = [];
    let from = 0;
    while (true) {
        const i = hay.indexOf(needle, from);
        if (i === -1) break;
        hits.push(i);
        from = i + needle.length;
    }
    const ranges = [];
    for (const i of hits) {
        const start = Math.max(0, i - PASSAGE_RADIUS);
        const end = Math.min(text.length, i + needle.length + PASSAGE_RADIUS);
        const last = ranges[ranges.length - 1];
        if (last && start <= last.end) {
            last.end = Math.max(last.end, end);
            last.hits += 1;
        } else {
            ranges.push({ start, end, hits: 1 });
        }
    }
    return {
        totalMatches: hits.length,
        passages: ranges.slice(0, MAX_PASSAGES).map(r => ({
            offset: r.start,
            hits: r.hits,
            text: text.slice(r.start, r.end),
        })),
        passagesOmitted: Math.max(0, ranges.length - MAX_PASSAGES),
    };
}

module.exports = { findPassages, PASSAGE_RADIUS, MAX_PASSAGES };
