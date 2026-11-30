/**
 * "Make this an assignment" (proposal 5.4): a request in chat that recurs ("every Monday, summarise…") can become a
 * Cowork assignment. For the chat group:
 *
 *   - `isRecurringRequest(text)`: whether to offer it under a message;
 *   - `offerAssignment(text)`: call it with the member's message after it was sent; when it recurs, the offer shows
 *     under the header (./CoworkHabitChip.tsx), the same place as Cowork's own "you ask this every Monday";
 *   - `makeAssignment(text)`: open "New assignment" with the sentence filled in, at its Review step (Bee has already
 *     read it); nothing is created until the member turns it on there.
 *
 * The sentence travels in this tab's storage, never in the address (./coworkHandedBrief.ts).
 */
import { navigate } from '@/router/history';
import { handBrief } from './coworkHandedBrief';

/** The address of the new-assignment page (./coworkSheetPanels.ts `new`). */
const NEW_ASSIGNMENT_PATH = '/app/cowork/new';

/** Words that by themselves make a request one that comes back, in English and Dutch. Whole words only. */
const RECURRING_WORDS = [
    'daily', 'weekly', 'monthly', 'weekdays', 'mondays', 'tuesdays', 'wednesdays', 'thursdays', 'fridays', 'saturdays', 'sundays',
    'dagelijks', 'wekelijks', 'maandelijks', 'maandags', 'dinsdags', 'woensdags', 'donderdags', 'vrijdags', 'zaterdags', 'zondags',
];
/** "every" / "elke" only counts before a moment: "every Monday", not "every file". */
const EVERY = ['every', 'each', 'elke', 'iedere', 'ieder', 'elk'];
const MOMENTS = [
    'day', 'week', 'month', 'morning', 'afternoon', 'evening', 'night', 'hour', 'quarter', 'year', 'weekday', 'workday',
    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
    'dag', 'week', 'maand', 'ochtend', 'morgen', 'middag', 'avond', 'nacht', 'uur', 'kwartaal', 'jaar', 'werkdag',
    'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag',
];
const RECURRING_PHRASES = ['each time', 'every time', 'whenever', 'telkens als', 'telkens wanneer', 'steeds als', 'elke keer als', 'zodra er'];

/** The words of a text, lower case, without punctuation. */
function wordsOf(text: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const ch of text.toLowerCase()) {
        if (ch.toLowerCase() !== ch.toUpperCase() || (ch >= '0' && ch <= '9')) word += ch;
        else if (word) { out.push(word); word = ''; }
    }
    if (word) out.push(word);
    return out;
}

/** @public Whether a chat request asks for something that comes back: then "Make this an assignment" is offered. */
export function isRecurringRequest(text: string | null | undefined): boolean {
    const plain = String(text ?? '').trim();
    if (!plain) return false;
    const words = wordsOf(plain);
    if (words.some((w) => RECURRING_WORDS.includes(w))) return true;
    if (words.some((w, i) => EVERY.includes(w) && MOMENTS.includes(words[i + 1] ?? ''))) return true;
    const spaced = ` ${words.join(' ')} `;
    return RECURRING_PHRASES.some((p) => spaced.includes(` ${p} `));
}

/**
 * Open "New assignment" with this sentence, at its Review step. `weekday` (0 Sunday … 6 Saturday) sets it to run every
 * week on that day when the sentence does not say when. Answers whether the sentence could travel; without storage the
 * page still opens, with an empty box.
 */
export function makeAssignment(text: string, weekday: number | null = null): boolean {
    const handed = handBrief(text, weekday);
    navigate(NEW_ASSIGNMENT_PATH);
    return handed;
}

/** The window event the offer listens to (./CoworkHabitChip.tsx). */
export const ASSIGNMENT_OFFER_EVENT = 'beeflow:assignment_offer';

/**
 * @public For the chat: offer "Make this an assignment" for a message that recurs ("every Monday, …"). Nothing is
 * created; the offer opens "New assignment" at its Review step. Answers whether it was offered.
 */
export function offerAssignment(text: string): boolean {
    if (!isRecurringRequest(text)) return false;
    window.dispatchEvent(new CustomEvent(ASSIGNMENT_OFFER_EVENT, { detail: { brief: text.slice(0, 4000) } }));
    return true;
}
