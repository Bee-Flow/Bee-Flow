// @typecheck strict
'use strict';

/**
 * The parts of a page that answer a query, found on the CPU. A search result's
 * page is long and its first screen is rarely the answer, so the model gets the
 * passages that match the query instead of the head of the page.
 *
 *   splitPassages(text)                       blocks of about TARGET_CHARS, each under
 *                                             the heading it sits in
 *   tokenize(text)                            lower-case words without accents, stop words
 *                                             out; long words also as their stem prefix
 *   bm25(queryTerms, docsTerms)               lexical relevance per doc (Okapi BM25)
 *   fuseRanks(rankings)                       reciprocal rank fusion of several orders
 *   rankPassages(query, passages, { score })  BM25, fused with a semantic score when the
 *                                             caller has one (embeddings, a cross-encoder)
 *   passageCandidates(query, passages)        the same in two steps, for a caller that scores
 *   rankFromScores(plan, semantic)            the candidates of several pages in one call
 *   excerpt(passages, ranked, budget)         the best passages within a character budget,
 *                                             in page order, gaps marked
 *
 * No model of its own: the semantic score is injected (integrations/nodeSearchTools.js
 * passes the configured embeddings or the CPU cross-encoder).
 */

const { fallback } = require('../../utils/bestEffort');

const TARGET_CHARS = 700;
const MAX_BLOCK_CHARS = 1200;
/** Passages per page that BM25 lets through to the (costlier) semantic score. */
const SEMANTIC_CANDIDATES = 8;
const RRF_K = 60;
const GAP = '\n\n[…]\n\n';

const STOP_WORDS = new Set(('de het een en of van in op te voor met aan door bij naar over uit als dan dat die dit deze is zijn was '
    + 'wordt worden er niet ook om tot maar nog wel hoe wat wie waar wanneer welke ik je jij u we wij ze zij hij '
    + 'the a an and or of in on to for with at by from as is are was were be been it its this that these those '
    + 'what which who how when where why do does did not no can will would should').split(' '));

/**
 * @typedef {{ text: string, heading: string, index: number }} Passage
 * @typedef {(query: string, texts: string[]) => Promise<number[] | null>} SemanticScore
 * @typedef {{ lexical: number[], byLexical: number[], anyHit: boolean, candidates: number[] }} PassagePlan
 */

/**
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
    const words = String(text || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u);
    /** @type {string[]} */
    const terms = [];
    for (const w of words) {
        if (!w || STOP_WORDS.has(w) || (w.length < 2 && !/\d/.test(w))) continue;
        terms.push(w);
        // A cheap stem: "prijzen" and "prijsopgave" share "prijs"-like prefixes far
        // more often than not, in Dutch and English alike.
        if (w.length > 6) terms.push(`${w.slice(0, 5)}*`);
    }
    return terms;
}

/**
 * Long blocks cut at sentence ends.
 * @param {string} block
 * @returns {string[]}
 */
function splitLongBlock(block) {
    if (block.length <= MAX_BLOCK_CHARS) return [block];
    /** @type {string[]} */
    const pieces = [];
    let current = '';
    for (const sentence of block.split(/(?<=[.!?])\s+/)) {
        if (current && current.length + sentence.length > TARGET_CHARS) { pieces.push(current); current = ''; }
        current = current ? `${current} ${sentence}` : sentence;
        while (current.length > MAX_BLOCK_CHARS) { pieces.push(current.slice(0, TARGET_CHARS)); current = current.slice(TARGET_CHARS); }
    }
    if (current) pieces.push(current);
    return pieces;
}

/**
 * @param {string} text  page text as ./pageText.js writes it (blank lines between blocks, "#" headings)
 * @returns {Passage[]}
 */
function splitPassages(text) {
    /** @type {Passage[]} */
    const out = [];
    let heading = '';
    /** @type {string[]} */
    let parts = [];
    let length = 0;
    const flush = () => {
        if (parts.length) out.push({ text: (heading ? `${heading}\n` : '') + parts.join('\n\n'), heading, index: out.length });
        parts = [];
        length = 0;
    };
    for (const raw of String(text || '').split(/\n{2,}/)) {
        const block = raw.trim();
        if (!block) continue;
        if (block.startsWith('#') && !block.includes('\n')) { flush(); heading = block; continue; }
        for (const piece of splitLongBlock(block)) {
            if (length && length + piece.length > MAX_BLOCK_CHARS) flush();
            parts.push(piece);
            length += piece.length;
            if (length >= TARGET_CHARS) flush();
        }
    }
    flush();
    return out;
}

/**
 * Okapi BM25 of every doc for the query.
 * @param {string[]} queryTerms
 * @param {string[][]} docs
 * @param {{ k1?: number, b?: number }} [params]
 * @returns {number[]}
 */
function bm25(queryTerms, docs, { k1 = 1.2, b = 0.75 } = {}) {
    if (!docs.length || !queryTerms.length) return docs.map(() => 0);
    const avgLength = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
    const unique = [...new Set(queryTerms)];
    /** @type {Map<string, number>} */
    const df = new Map(unique.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
    return docs.map((doc) => {
        /** @type {Map<string, number>} */
        const tf = new Map();
        for (const t of doc) tf.set(t, (tf.get(t) || 0) + 1);
        let score = 0;
        for (const t of unique) {
            const f = tf.get(t) || 0;
            if (!f) continue;
            const n = df.get(t) || 0;
            const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
            score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.length / avgLength)));
        }
        return score;
    });
}

/**
 * Indices ordered by score, best first (ties keep their order).
 * @param {number[]} scores
 */
function orderOf(scores) {
    return scores.map((s, i) => ({ s, i })).sort((x, y) => y.s - x.s || x.i - y.i).map((x) => x.i);
}

/**
 * Reciprocal rank fusion: each ranking lists indices best first.
 * @param {number[][]} rankings
 * @param {number} [k]
 * @returns {Map<number, number>}
 */
function fuseRanks(rankings, k = RRF_K) {
    /** @type {Map<number, number>} */
    const fused = new Map();
    for (const ranking of rankings) {
        ranking.forEach((index, rank) => fused.set(index, (fused.get(index) || 0) + 1 / (k + rank + 1)));
    }
    return fused;
}

/**
 * The lexical side of ranking ONE page: BM25 per passage, and the candidates a
 * semantic score is asked about. A caller that scores several pages at once
 * (one embedding call for a whole search) takes the candidates of each, scores
 * them together and hands each page its share to rankFromScores.
 * @param {string} query
 * @param {Passage[]} passages
 * @param {{ limit?: number }} [opts]  candidates at most (SEMANTIC_CANDIDATES)
 * @returns {PassagePlan}
 */
function passageCandidates(query, passages, { limit = SEMANTIC_CANDIDATES } = {}) {
    const lexical = bm25(tokenize(query), passages.map((p) => tokenize(p.text)));
    const byLexical = orderOf(lexical);
    const anyHit = lexical.some((s) => s > 0);
    // BM25 picks the candidates; without a single word in common (a synonym, another
    // language) the first passages of the page are the candidates instead.
    const candidates = anyHit ? byLexical.slice(0, limit).filter((i) => lexical[i] > 0) : byLexical.slice(0, limit);
    return { lexical, byLexical, anyHit, candidates };
}

/**
 * The passages of ONE page, best first, each with its score (0 = no evidence).
 * @param {string} query
 * @param {Passage[]} passages
 * @param {{ score?: SemanticScore | null }} [opts]
 * @returns {Promise<{ index: number, score: number }[]>}
 */
async function rankPassages(query, passages, { score = null } = {}) {
    if (!passages.length) return [];
    const plan = passageCandidates(query, passages);
    const semantic = score
        ? await score(query, plan.candidates.map((i) => passages[i].text)).catch((e) => fallback('core/webSearch/passages:semantic', e, null))
        : null;
    return rankFromScores(plan, semantic);
}

/**
 * A page's passages, best first, from its plan and the semantic scores of its
 * candidates (null or the wrong length: BM25 alone).
 * @param {PassagePlan} plan
 * @param {number[] | null} semantic
 * @returns {{ index: number, score: number }[]}
 */
function rankFromScores({ lexical, byLexical, anyHit, candidates }, semantic) {
    if (!semantic || semantic.length !== candidates.length) {
        return byLexical.map((index) => ({ index, score: lexical[index] }));
    }
    const bySemantic = orderOf(semantic).map((pos) => candidates[pos]);
    // Without lexical evidence the candidates are just the page order: only the semantic order counts.
    const fused = fuseRanks(anyHit ? [candidates, bySemantic] : [bySemantic]);
    const rest = byLexical.filter((i) => !fused.has(i)).map((index) => ({ index, score: 0 }));
    const ranked = [...fused].sort((x, y) => y[1] - x[1]).map(([index, s]) => ({ index, score: s }));
    return [...ranked, ...rest];
}

/**
 * The best passages within `budget` characters, in page order, gaps marked.
 * With no evidence at all, the start of the page.
 * @param {Passage[]} passages
 * @param {{ index: number, score: number }[]} ranked
 * @param {number} budget
 * @returns {string}
 */
function excerpt(passages, ranked, budget) {
    if (!passages.length || budget <= 0) return '';
    const withEvidence = ranked.filter((r) => r.score > 0);
    const order = withEvidence.length ? withEvidence.map((r) => r.index) : passages.map((p) => p.index);
    /** @type {number[]} */
    const chosen = [];
    let used = 0;
    for (const index of order) {
        const length = passages[index].text.length;
        if (chosen.length && used + length > budget) continue;
        chosen.push(index);
        used += length;
        if (used >= budget) break;
    }
    chosen.sort((x, y) => x - y);
    let out = '';
    chosen.forEach((index, i) => {
        const text = passages[index].text;
        if (i === 0) out = index > 0 ? `[…]\n\n${text}` : text;
        else out += (index === chosen[i - 1] + 1 ? '\n\n' : GAP) + text;
    });
    if (chosen[chosen.length - 1] < passages.length - 1) out += '\n\n[…]';
    return out.length > budget * 1.5 ? `${out.slice(0, Math.round(budget * 1.5))}…` : out;
}

module.exports = {
    tokenize,
    splitPassages,
    bm25,
    fuseRanks,
    rankPassages,
    passageCandidates,
    rankFromScores,
    excerpt,
    _internals: { orderOf, splitLongBlock, TARGET_CHARS, MAX_BLOCK_CHARS, SEMANTIC_CANDIDATES },
};
