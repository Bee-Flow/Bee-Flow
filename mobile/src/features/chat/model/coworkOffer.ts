/**
 * "You ask this every Monday. Make this an assignment?": the one offer Cowork makes in a chat. Accepting opens
 * Cowork with the message as the brief and the weekday it noticed; nothing is created until the person confirms
 * there (the web's makeAssignment, CoworkHabitChip.tsx).
 */

/** The weekday names the offer says, as the web keys them: 0 is Sunday. */
export const WEEKDAYS: readonly (readonly [key: string, en: string])[] = [
    ['cowork_habits.day.0', 'Sunday'],
    ['cowork_habits.day.1', 'Monday'],
    ['cowork_habits.day.2', 'Tuesday'],
    ['cowork_habits.day.3', 'Wednesday'],
    ['cowork_habits.day.4', 'Thursday'],
    ['cowork_habits.day.5', 'Friday'],
    ['cowork_habits.day.6', 'Saturday'],
];

/** The day an offer names; a number outside the week reads as Monday, as on the web. */
export function weekdayWords(weekday: number): readonly [key: string, en: string] {
    return WEEKDAYS[weekday] ?? (WEEKDAYS[1] as (typeof WEEKDAYS)[number]);
}

/** The longest message that travels as a brief. */
const MAX_BRIEF = 4000;

/** Where "Make this an assignment" goes: Cowork, with the brief and the weekday in the address. */
export function coworkOfferHref(brief: string, weekday: number): string {
    const text = brief.trim().slice(0, MAX_BRIEF);
    return `/cowork?brief=${encodeURIComponent(text)}&weekday=${encodeURIComponent(String(weekday))}`;
}
