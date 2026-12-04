/**
 * The sentence the Cowork composer starts with when a chat offered "Make this an assignment": the message, and the
 * weekday Cowork noticed it comes back on. The composer's AI works out the schedule from the sentence and a sheet
 * asks before anything is created.
 */

import type { TranslateFn } from '@/core/i18n';

const DAYS: readonly (readonly [key: string, en: string])[] = [
    ['cowork_habits.day.0', 'Sunday'],
    ['cowork_habits.day.1', 'Monday'],
    ['cowork_habits.day.2', 'Tuesday'],
    ['cowork_habits.day.3', 'Wednesday'],
    ['cowork_habits.day.4', 'Thursday'],
    ['cowork_habits.day.5', 'Friday'],
    ['cowork_habits.day.6', 'Saturday'],
];

/** `brief` read from a route parameter, and `weekday` as the text of a number 0 (Sunday) to 6; either may be missing. */
export function offerBrief(brief: string | undefined, weekday: string | undefined, t: TranslateFn): string {
    const text = (brief ?? '').trim();
    if (!text) return '';
    const day = weekday !== undefined && weekday.trim() !== '' && Number.isInteger(Number(weekday)) ? DAYS[Number(weekday)] : undefined;
    if (!day) return text;
    return t('mobile.cowork.offer_brief', 'Every {day}: {brief}', { day: t(day[0], day[1]), brief: text });
}
