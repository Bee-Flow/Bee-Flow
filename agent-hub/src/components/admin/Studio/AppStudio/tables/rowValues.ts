import { displayValue } from '../runtime/uiBits';
import type { TranslateFn } from '@/hooks/useTranslation';

/** A choice as the screen renders it. */
export interface OptionPair {
    value: string;
    label: string;
}

/** A choice stored as an object. */
interface OptionObject {
    value?: unknown;
    label?: unknown;
}

/** The members of a model field the row editor reads. */
export interface RowField {
    type?: string;
    options?: unknown[];
    [key: string]: unknown;
}

/**
 * App Studio — how ONE cell value travels between the record endpoints and an
 * editor.
 *
 * The rows come back exactly as SQLite holds them (see the server's
 * queryCompiler.coerceValue): a yes/no is 0 or 1, a multi-select or file is a
 * JSON string, everything else is the literal. The row grid and the spreadsheet
 * import both read and write through these helpers, so a pasted value and a
 * typed value land in the column identically.
 */

/** A choice as the model stores it — options are strings OR { value, label }. */
function optionPair(option: unknown): OptionPair {
    if (option && typeof option === 'object') {
        const value = (option as OptionObject).value ?? (option as OptionObject).label ?? '';
        return { value: String(value), label: String((option as OptionObject).label ?? value) };
    }
    return { value: String(option ?? ''), label: String(option ?? '') };
}

/** The usable choices of a select/multi-select field (blank placeholders drop). */
export function optionPairs(field: RowField | null | undefined) {
    const raw = Array.isArray(field?.options) ? field.options : [];
    return raw.map(optionPair).filter((o: OptionPair) => o.value !== '');
}

/** Multi-select/file values arrive as a JSON string; a single value as itself. */
export function listValue(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string' && value.trim().startsWith('[')) {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
    }
    return value == null || value === '' ? [] : [value];
}

/** SQLite has no boolean: 0/1 (and their text forms) mean no/yes. */
export function boolValue(value: unknown) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    const t = String(value ?? '').trim().toLowerCase();
    return t === '1' || t === 'true' || t === 'yes';
}

const intlTag = (locale: string): string => (locale === 'en' ? 'en-GB' : locale);

/** The parts of 'YYYY-MM-DD[ T]HH:mm[:ss]' without a zone, or null. */
function wallClock(text: string): number[] | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/.exec(text);
    return m ? m.slice(1).map((x) => Number(x || 0)) : null;
}

/**
 * A stored date or moment as the person's locale writes it ("14 Mar 2026", "14 Mar 2026, 09:30").
 * A day, or a moment without a zone, is written as stored on every clock: '2026-03-14' read
 * through the viewer's zone would shift the day for everyone west of Greenwich. A moment with a
 * zone is shown in the viewer's own time. Text that is not a date stays as it is.
 */
export function dateText(value: unknown, type: string, locale: string): string {
    const text = String(value ?? '').trim();
    if (!text) return '';
    const day: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
    const time: Intl.DateTimeFormatOptions = type === 'datetime' ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {};
    const parts = wallClock(text);
    try {
        if (parts) {
            const [y, mo, d, h, mi, sec] = parts;
            return new Intl.DateTimeFormat(intlTag(locale), { ...day, ...time, timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, d, h, mi, sec)));
        }
        const at = new Date(text);
        return Number.isNaN(at.getTime()) ? text : new Intl.DateTimeFormat(intlTag(locale), { ...day, ...time }).format(at);
    } catch {
        return text.replace('T', ' ');
    }
}

/**
 * The text a read-only cell shows. With the person's `locale` a date is written the way they
 * read dates (dateText); without it, as stored.
 */
export function cellText(value: unknown, field: RowField | null | undefined, t?: TranslateFn | null, locale?: string | null) {
    const type = field?.type || 'text';
    if (type === 'bool') return boolValue(value)
        ? (t ? t('studio_apps_tables.cell.yes', 'Yes') : 'Yes')
        : (t ? t('studio_apps_tables.cell.no', 'No') : 'No');
    if (type === 'multiselect' || type === 'file') {
        const list = listValue(value);
        return list.length ? list.map((v: unknown) => optionPair(v).label).join(', ') : displayValue(null);
    }
    if (type === 'date' || type === 'datetime') {
        const text = locale ? dateText(value, type, locale) : String(value ?? '').replace('T', ' ');
        return text || displayValue(null);
    }
    if (type === 'select') {
        const match = optionPairs(field).find((o: OptionPair) => o.value === String(value ?? ''));
        return match ? match.label : displayValue(value);
    }
    return displayValue(value);
}

/** What a date/datetime input needs: it only accepts 'YYYY-MM-DD[THH:mm]'. */
export function dateInputValue(value: unknown, type: string | undefined) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    return type === 'datetime' ? text.replace(' ', 'T').slice(0, 16) : text.slice(0, 10);
}
