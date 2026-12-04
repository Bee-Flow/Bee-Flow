import { shortDate } from '@/utils/displayDates';

/**
 * Dates on the meeting screens in the interface's own format: "27 Nov" in a
 * list (the year only when it is not this one), "27 Nov 2026" on the meeting
 * itself. Never "11/27/2026" in one place and "27-11-2026" in another.
 * The words are the app's shared ones (utils/displayDates).
 */
export function meetingDate(value: unknown, locale: string | undefined, withYear: 'always' | 'other-years' = 'other-years'): string {
    return typeof value === 'string' || typeof value === 'number' ? shortDate(value, locale, { year: withYear }) : '';
}
