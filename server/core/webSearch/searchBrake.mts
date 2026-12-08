/**
 * The brake on searching on and on within one chat turn.
 *
 * Every model round that searches the web is a full model call before the person reads a word. A turn may take
 * WEB_SEARCH_ROUNDS_BEFORE_NUDGE such rounds freely (default 2, 0 = no brake); from the next one, each search
 * result of the round ends with one line telling the model to answer from what it has. A round counts once,
 * however many searches or queries it held, and only when a search of it answered: a refused or failed search
 * gave the model nothing to answer from.
 *
 *   brakeSearchRound(turn, results, nameOf, addNote, answered)   count the round on the turn's own counter and, past the
 *                                                      free rounds, hand the note to each of its search results
 */

import { envInt } from '../../utils/envNumber.mts';

const SEARCH_TOOL = 'agent_search';

export const ANSWER_NOW_NOTE = '> You have now searched the web in several rounds of this turn. Answer now from what you have; '
    + 'search again only if something essential for the answer is still missing.';

/** WEB_SEARCH_ROUNDS_BEFORE_NUDGE: search rounds per turn before the note is added (default 2, 0 = never). */
export function roundsBeforeNudge(): number {
    return envInt('WEB_SEARCH_ROUNDS_BEFORE_NUDGE', 2, { min: 0 });
}

/** The per-turn counter: any object that lives as long as the turn. */
export interface SearchRoundCounter { webSearchRounds?: number }

export function brakeSearchRound<R>(
    turn: SearchRoundCounter, results: R[], nameOf: (result: R) => string | undefined, addNote: (result: R, note: string) => void,
    answered: (result: R) => boolean = () => true,
): void {
    const searches = results.filter((r) => nameOf(r) === SEARCH_TOOL && answered(r));
    if (!searches.length) return;
    turn.webSearchRounds = (turn.webSearchRounds || 0) + 1;
    const free = roundsBeforeNudge();
    if (free === 0 || turn.webSearchRounds <= free) return;
    for (const r of searches) addNote(r, `\n\n${ANSWER_NOW_NOTE}`);
}
