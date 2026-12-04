/**
 * Where the file-panel selection of a turn sits in the request: at the start of the person's own message, so it is
 * the first thing the model reads about the task. A system message would be lifted into the system prompt by a hosted
 * adapter, far from the person's words, and a short "maak dit korter" would read as a follow-up of the previous answer.
 *
 * The block was resolved and scanned by the Privacy Shield before (./fileSelection.mts); it is placed after the input
 * gates, so the stored message and its tokenised copy stay the person's own words. Pure: changes the message list in
 * place.
 */

import { languageOfText } from '../../../integrations/pdfDeliveryName.mts';

/** What follows the selection block, before the person's words. */
export const PERSON_HEADING = "## The person's message";

/**
 * The reply language, said where the model reads it: the block is English and longer than the person's words, so
 * "the language of the user's latest message" read as English and a Dutch request got an English answer.
 */
function languageLine(personText: string): string {
    const dutch = languageOfText(personText) === 'nl' || saysDutch(personText) ? 'Dutch, ' : '';
    return `Reply in ${dutch}the language of the person's message below; this block is in English only for you.`;
}

/** Words of a short request that are Dutch and not English ("maak dit korter", "herschrijf alleen deze regel"). */
const SHORT_DUTCH: ReadonlySet<string> = new Set([
    'dit', 'deze', 'dat', 'maak', 'zet', 'alleen', 'regel', 'graag', 'kun', 'kunt', 'je', 'jij', 'mijn', 'onze', 'naar', 'ook', 'nog',
    'wel', 'maar', 'als', 'om', 'er', 'hier', 'waar', 'wat', 'hoe', 'geen', 'alle', 'korter', 'langer', 'herschrijf', 'verander',
    'pas', 'aan', 'voeg', 'toe', 'haal', 'weg', 'zin', 'tekst', 'dia', 'punt', 'eerste', 'tweede', 'laatste',
]);
const SHORT_ENGLISH: ReadonlySet<string> = new Set([
    'this', 'that', 'these', 'make', 'put', 'only', 'line', 'please', 'can', 'could', 'my', 'our', 'also', 'but', 'if', 'here', 'what',
    'how', 'all', 'shorter', 'longer', 'rewrite', 'change', 'add', 'remove', 'sentence', 'text', 'slide', 'point', 'first', 'second', 'last',
]);

/** Whether a short request reads as Dutch by its words (plain string work: the text is the person's own). */
function saysDutch(text: string): boolean {
    let nl = 0;
    let en = 0;
    let word = '';
    for (const ch of `${text.toLowerCase()} `) {
        if ((ch >= 'a' && ch <= 'z') || ch === '\u00eb' || ch === '\u00e9') { word += ch; continue; }
        if (SHORT_DUTCH.has(word)) nl += 1;
        if (SHORT_ENGLISH.has(word)) en += 1;
        word = '';
    }
    return nl > en;
}

const textOf = (content: unknown): string => (typeof content === 'string' ? content
    : Array.isArray(content) ? (content as Part[]).map((p) => (p && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('\n') : '');

type Part = { type?: string; text?: string } & Record<string, unknown>;
type Message = { role?: string; content?: unknown };

/** Put the selection block in front of the last user message of `messages`; true when it was placed. */
export function putSelectionFirst(messages: Message[], block: string | null | undefined): boolean {
    const head = typeof block === 'string' ? block.trim() : '';
    if (!head) return false;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i];
        if (!m || m.role !== 'user') continue;
        const lead = `${head}\n${languageLine(textOf(m.content))}`;
        if (typeof m.content === 'string') {
            m.content = `${lead}\n\n${PERSON_HEADING}\n${m.content}`;
            return true;
        }
        if (Array.isArray(m.content)) {
            m.content = [{ type: 'text', text: `${lead}\n\n${PERSON_HEADING} (and what it holds, below)` } as Part, ...(m.content as Part[])];
            return true;
        }
        return false;
    }
    return false;
}
