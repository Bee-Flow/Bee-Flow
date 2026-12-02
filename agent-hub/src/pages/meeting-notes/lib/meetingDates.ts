import { intlLocale } from '@/hooks/useLocaleFormat';

/**
 * Dates on the meeting screens in the interface's own format: "27 Nov" in a
 * list (the year only when it is not this one), "27 Nov 2026" on the meeting
 * itself. Never "11/27/2026" in one place and "27-11-2026" in another.
 */
export function meetingDate(value: unknown, locale: string | undefined, withYear: 'always' | 'other-years' = 'other-years'): string {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const year = withYear === 'always' || d.getFullYear() !== new Date().getFullYear();
    try {
        return new Intl.DateTimeFormat(intlLocale(locale), year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }).format(d);
    } catch {
        return d.toDateString();
    }
}
