// @typecheck strict
'use strict';

// PostgreSQL 15 built-ins only. Unknown languages still get the exact index
// and semantic retrieval. Never interpolate a user-supplied locale into SQL.
const STEM = new Map(Object.entries({
    ar: 'arabic', hy: 'armenian', eu: 'basque', ca: 'catalan', da: 'danish', nl: 'dutch',
    en: 'english', fi: 'finnish', fr: 'french', de: 'german', el: 'greek', hi: 'hindi',
    hu: 'hungarian', id: 'indonesian', ga: 'irish', it: 'italian', lt: 'lithuanian',
    ne: 'nepali', no: 'norwegian', nb: 'norwegian', pt: 'portuguese', ro: 'romanian',
    ru: 'russian', sr: 'serbian', es: 'spanish', sv: 'swedish', ta: 'tamil',
    tr: 'turkish', yi: 'yiddish',
}));
const hints = {
    nl: 'de het een van voor zijn wat hoe welke en aanvragen', en: 'the a of for is are what how which and',
    de: 'der das die ein eine und für ist wie was', fr: 'le la les des une pour et est comment quel',
    es: 'el los las una para del que cómo qué cuál', it: 'il gli per della delle come quale nel',
    pt: 'os das dos uma para do qual são em', ru: 'как что это для на или из',
};
const segmenter = new Intl.Segmenter('und', { granularity: 'word' });
/** @param {string} text */
function terms(text) {
    return Array.from(segmenter.segment(text.normalize('NFC')), part => part.isWordLike ? part.segment : '').filter(Boolean);
}
/** @param {string} text */
function language(text, supplied = 'auto') {
    const tag = String(supplied || '').toLowerCase().split(/[-_]/)[0];
    if (/^[a-z]{2,3}$/.test(tag) && tag !== 'und') return tag;
    const sample = text.slice(0, 2048);
    if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(sample)) return 'ja';
    if (/\p{Script=Han}/u.test(sample)) return 'zh';
    if (/\p{Script=Hangul}/u.test(sample)) return 'ko';
    if (/\p{Script=Thai}/u.test(sample)) return 'th';
    if (/\p{Script=Greek}/u.test(sample)) return 'el';
    if (/\p{Script=Arabic}/u.test(sample) && /(?:ال|في|من)/u.test(sample)) return 'ar';
    const words = new Set(terms(sample.toLowerCase()));
    let best = 'und', count = 0;
    for (const [code, list] of Object.entries(hints)) {
        const hits = list.split(' ').filter(w => words.has(w)).length;
        if (hits > count) { best = code; count = hits; }
        else if (hits === count) best = 'und';
    }
    return best;
}
/** @param {string} lang */
function stemmer(lang) { return STEM.get(lang) || 'simple'; }

// Only context from the already screened document body may go to the
// embedding provider. Filenames, source URIs and private metadata stay local.
/** @param {string} text */
function documentContext(text) {
    const intro = text.trim().split(/\r?\n/, 1)[0].trim();
    return Array.from(intro).slice(0, 180).join('');
}
/** @param {string} body @param {string | null | undefined} intro */
function contextualText(body, intro) {
    return intro && !body.includes(intro) ? intro + '\n' + body : body;
}

// Small differences can reverse a condition in any language. Collapse
// identical text only, before and after ranking, retaining the best source.
/** @template {{ content?: string, score?: number, score_kind?: unknown }} T @param {T[]} rows */
function uniquePassages(rows) {
    /** @type {Map<string, T>} */
    const best = new Map();
    for (const row of rows) {
        const body = String(row.content || '').normalize('NFC').trim();
        const previous = best.get(body);
        // A neighbor in the first branch can be a direct hit in the second.
        // Replacing a Map value keeps the interleaved position intact.
        if (!previous || (previous.score_kind === row.score_kind && (row.score ?? 0) > (previous.score ?? 0))) {
            best.set(body, row);
        }
    }
    return [...best.values()];
}

// A cross-encoder sigmoid is not a probability. Preserve a weak top
// match only when the independent original ranking also put it first.
/** @param {number} rank @param {number} index @param {number} score */
function cpuScoreKind(rank, index, score) {
    return rank === 0 && index === 0 && score < 0.01 ? 'cpu_consensus' : 'cpu';
}

// A score from a different algorithm is never compared to the configured
// provider's cut. Legacy remote services supply only a bare number.
/** @param {{ score?: number, rerank_score?: number, score_kind?: unknown }} row @param {number} legacyFloor */
function relevant(row, legacyFloor) {
    const score = row.score ?? row.rerank_score ?? 0;
    if (!Number.isFinite(score)) return false;
    switch (row.score_kind) {
        case 'rrf': return score >= 0.01;
        case 'cpu_consensus': return score >= 0.001;
        case 'llama': case 'cpu': case 'provider': return score >= 0.01;
        case 'cohere': case 'sidecar': return score >= require('../../utils/envNumber.mts').envNumber('KB_MIN_SCORE', 0.35);
        default: return score >= legacyFloor;
    }
}

/** @param {string} query @param {number} topK */
function retrievalPlan(query, topK) {
    /** @type {Record<string, string>} */
    const filters = {};
    // Keep interior dots in versions. Sentence punctuation does not belong
    // to the filter value, including in questions without ASCII punctuation.
    const cleaned = query.replace(/(?:^|\s)(type|version|date):([\p{L}\p{N}_.-]{0,47}[\p{L}\p{N}_-])[.?!,;。？！،؟؛，；]*(?=\s|$)/gu, (token, key, value) => {
        if (key === 'date' && !/^\d{4}(?:-\d{2}){0,2}$/.test(value)) return token;
        filters[key] = value;
        return ' ';
    }).trim();
    query = cleaned || query;
    const years = [...new Set(query.match(/\b(?:19|20)\d{2}\b/g) || [])];
    const parts = query.split(/[?？؟;；\n]+/u).map(s => s.trim()).filter(s => terms(s).length >= 2);
    let variants = [query];
    if (years.length === 2) {
        const [first, second] = years;
        const middle = query.slice(query.indexOf(first) + first.length, query.indexOf(second)).trim();
        if (terms(middle).length <= 1) {
            variants = years.map(year => query.slice(0, query.indexOf(first)) + year + query.slice(query.indexOf(second) + second.length));
        } else variants = years.map(year => query.replace(/\b(?:19|20)\d{2}\b/g, value => value === year ? value : '').replace(/\s+/g, ' ').trim());
    } else if (parts.length === 2) variants = parts;
    const mode = variants.length > 1 ? 'compare' : terms(query).length <= 3 ? 'short' : 'standard';
    return { variants, filters, query, mode, depth: mode === 'short' ? topK : Math.min(50, topK + 3) };
}

// Keep whole words, including terms beginning with hi- or hoe-.
const answerLanguage = 'Use the language requested by the user, otherwise the language of their question. Preserve names, dates, numbers and units. Identify conflicting versions and say when evidence is insufficient.';
/** @param {string} query */
function preprocessQuery(query) {
    const cleaned = query.normalize('NFC').trim()
        .replace(/^(?:hey|hi|hello|hoi|hallo|beste)(?:[,.!]?\s+)/iu, '')
        .replace(/^(?:can you|could you|would you|please|kun je|kunt u|wil je|zou je)\s+/iu, '')
        .replace(/^(?:tell me about|explain|describe|what is|what are|how do|how does|wat is|wat zijn|hoe werkt|hoe kan|ik zoek informatie over|ik wil weten over|i want to know about|i need info on)\s+/iu, '')
        .replace(/[?？؟]+$/u, '').trim();
    return cleaned.length >= 5 ? cleaned : query.trim();
}

const followUpPrefixes = ['and', 'what about', 'how about', 'en', 'hoe zit het met', 'und', 'et', 'y', 'e', 'а', 'и', 'وماذا', 'و'];
const followUpSuffixes = ['呢', 'では', 'はどう', '은요', '는요'];

/** @param {string} query */
function isFollowUp(query) {
    const text = query.trim().toLowerCase();
    const body = text.endsWith('?') || text.endsWith('？') ? text.slice(0, -1) : text;
    return followUpSuffixes.some(suffix => body.endsWith(suffix)) ||
        followUpPrefixes.some(prefix => text === prefix ||
            (text.startsWith(prefix) && text.charAt(prefix.length).trim() === ''));
}

// Only a vector is reused. Previous text, files, answers and citations never
// leave their original turn. A new subject replaces the previous vector.
/** @param {string} query @param {string} current @param {string | null} previous */
function contextualVector(query, current, previous) {
    if (!previous || !isFollowUp(query) || terms(query).length > 8) return current;
    const before = JSON.parse(previous);
    const now = JSON.parse(current);
    if (before.length !== now.length) return current;
    return JSON.stringify(now.map((/** @type {number} */ value, /** @type {number} */ i) => value * 0.45 + before[i] * 0.55));
}

module.exports = { contextualVector, cpuScoreKind, answerLanguage, preprocessQuery, terms, language, stemmer, documentContext, contextualText, uniquePassages, relevant, retrievalPlan };
