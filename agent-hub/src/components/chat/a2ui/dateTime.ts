/**
 * DateTimeInput between the data model (ISO 8601) and the browser's own pickers: `date` (YYYY-MM-DD), `time` (HH:MM)
 * or `datetime-local` (YYYY-MM-DDTHH:MM, no zone).
 */
export type DateTimeMode = 'date' | 'time' | 'datetime-local';

export function dateTimeMode(enableDate: unknown, enableTime: unknown): DateTimeMode {
    if (enableDate === true && enableTime !== true) return 'date';
    if (enableTime === true && enableDate !== true) return 'time';
    return 'datetime-local';
}

const DATE = /^(\d{4}-\d{2}-\d{2})/;
const TIME = /(?:^|T)(\d{2}:\d{2})/;

/** An ISO 8601 value as the picker of `mode` takes it, or '' when it has none. */
export function toInputValue(iso: string, mode: DateTimeMode): string {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- DATE and TIME are fixed-width digit patterns without quantifiers on groups: linear
    const value = iso.trim();
    const date = DATE.exec(value)?.[1] ?? '';
    const time = TIME.exec(value)?.[1] ?? '';
    if (mode === 'date') return date;
    if (mode === 'time') return time;
    return date ? `${date}T${time || '00:00'}` : '';
}
