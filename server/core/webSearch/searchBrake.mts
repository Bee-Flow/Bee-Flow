/**
 * The brake on looking things up on and on within one chat turn.
 *
 * Every model round that looks something up on the web (a search with agent_search, a page read with read_url) is
 * a full model call before the person reads a word. A turn may take WEB_SEARCH_ROUNDS_BEFORE_NUDGE such rounds
 * freely (default 2, 0 = no brake); from the next one, each search and page result of the round ends with one line
 * telling the model to answer from what it has. A round counts once, however many searches, queries or pages it
 * held, and only when one of them answered: a refused or failed search, or a page that could not be read, gave the
 * model nothing to answer from.
 *
 *   brakeSearchRound(turn, results, nameOf, addNote, answered)   count the round on the turn's own counter and, past the
 *                                                      free rounds, hand the note to each of its lookups that answered
 *   lookupAnswered(result)                             whether a tool's result is an answer and not an error
 */

import { envInt } from '../../utils/envNumber.mts';

/** The tools that look something up on the web: a search, and the reader of one page. */
const LOOKUP_TOOLS: ReadonlySet<string> = new Set(['agent_search', 'read_url']);

export const ANSWER_NOW_NOTE = '> You have now looked things up on the web in several rounds of this turn. Answer now from what you have; '
    + 'search or read again only if something essential for the answer is still missing.';

/** WEB_SEARCH_ROUNDS_BEFORE_NUDGE: lookup rounds per turn before the note is added (default 2, 0 = never). */
export function roundsBeforeNudge(): number {
    return envInt('WEB_SEARCH_ROUNDS_BEFORE_NUDGE', 2, { min: 0 });
}

/**
 * Whether a lookup's result is an answer: not an error object, and not an error written as JSON text (read_url
 * answers in text, its refusals too). Nothing at all is no answer.
 */
export function lookupAnswered(result: unknown): boolean {
    if (typeof result === 'string') return !result.trimStart().startsWith('{"error"');
    if (!result || typeof result !== 'object') return false;
    return !(result as { error?: unknown }).error;
}

/** The per-turn counter: any object that lives as long as the turn. */
export interface SearchRoundCounter { webSearchRounds?: number }

export function brakeSearchRound<R>(
    turn: SearchRoundCounter, results: R[], nameOf: (result: R) => string | undefined, addNote: (result: R, note: string) => void,
    answered: (result: R) => boolean = () => true,
): void {
    const lookups = results.filter((r) => LOOKUP_TOOLS.has(nameOf(r) ?? '') && answered(r));
    if (!lookups.length) return;
    turn.webSearchRounds = (turn.webSearchRounds || 0) + 1;
    const free = roundsBeforeNudge();
    if (free === 0 || turn.webSearchRounds <= free) return;
    for (const r of lookups) addNote(r, `\n\n${ANSWER_NOW_NOTE}`);
}
