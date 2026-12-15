import type { SearchCandidate } from './stepPalette.types';

/**
 * Words a search phrase may contain without having to match anything.
 *
 * Deliberately short: only connectives, nothing that could ever be the thing
 * someone is looking for. "of" is in both languages and means different things
 * in each ("or" in Dutch), which is exactly why it carries no signal here.
 */
const SEARCH_STOP_WORDS = new Set('a an the to of in on at for and or with from into by een de het naar van op voor en met uit bij om dat die'.split(' '));

/**
 * A phrase has to work. Every bucket in rank() matches the WHOLE query as one
 * substring, so "send an email" scored nothing at all — no label, description
 * or keyword string holds those three words in that order — and the palette
 * answered "No matches" for a step that exists twice over. The keyword corpus
 * above is deliberately rich ("KEYWORDS ARE NOT DECORATION") and a multi-word
 * query threw all of it away, which is the shape most people type.
 *
 * Returns a predicate over one candidate's searchable text. It answers false
 * for a SINGLE-word query, so those rank exactly as they always did, and
 * false when every word is a connective — `[].every()` is true, so "the"
 * would otherwise match the whole palette. Connectives are dropped rather
 * than required: nothing anywhere contains "an", so requiring it put the
 * query straight back to "No matches".
 */
function wordMatcher(q: string): (hay: string) => boolean {
    const all = q.split(/\s+/).filter(Boolean);
    const words = all.filter((tok: string) => !SEARCH_STOP_WORDS.has(tok));
    if (all.length < 2 || !words.length) return () => false;
    // EVERY word must land, or "send email" would surface everything that
    // merely mentions "send".
    return (hay: string) => words.every((tok: string) => hay.includes(tok));
}

function exactMatch(c: SearchCandidate, q: string, label: string, tool: string) {
    return label === q || tool === q || (c.key === q && c.payload.kind === q);
}

export function rank(candidates: SearchCandidate[], q: string) {
    // Bucket 4 (see wordMatcher) is additive and LAST: every whole-query
    // bucket keeps its meaning and its order, so nothing that matched
    // before matches differently now. It only adds results that used to
    // be silence.
    const byWord = wordMatcher(q);
    const ranked: Array<SearchCandidate & { _bucket: number }> = [];
    for (const c of candidates) {
        const label = (c.label || '').toLowerCase();
        const desc = `${c.secondary || ''} ${c.description || ''}`.toLowerCase();
        const tool = (c.tool || '').toLowerCase();
        const kw = (c.keywords || '').toLowerCase();
        let bucket = -1;
        // A familiar step id such as "set" or "loop" must win over an
        // unrelated app action containing that word in its display name.
        if (exactMatch(c, q, label, tool)) bucket = 0;
        else if (label.startsWith(q)) bucket = 1;
        else if (label.includes(q)) bucket = 2;
        else if (desc.includes(q) || kw.includes(q) || tool.includes(q)) bucket = 3;
        // Joined with spaces so a word can never straddle two fields.
        else if (byWord(`${label} ${desc} ${kw} ${tool}`)) bucket = 4;
        if (bucket === -1) continue;
        ranked.push({ ...c, _bucket: bucket });
    }
    ranked.sort((a, b) => a._bucket - b._bucket);
    return ranked;
}
