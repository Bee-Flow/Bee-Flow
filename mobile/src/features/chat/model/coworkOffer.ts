/**
 * "You ask this every Monday. Make this an assignment?": the one offer Cowork makes in a chat. Accepting opens
 * Cowork with the message as the brief and the weekday it noticed; nothing is created until the person confirms
 * there (the web's makeAssignment, CoworkHabitChip.tsx).
 */

import { WEEKDAYS } from '@/shared/lib/weekdayWords';

export { WEEKDAYS };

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
