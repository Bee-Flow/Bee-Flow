// The values of a Word template's form: a text per text field, rows per list, ticked or not per yes/no choice; and
// what is sent to the fill (every field present, empty rows of a list left out, so nothing prints "undefined").

import type { WordField } from '@/api/queries/wordTemplates';

export type WordRow = Record<string, string>;
export type WordValue = string | boolean | WordRow[];
export type WordValues = Record<string, WordValue>;

const emptyRow = (columns: readonly { key: string }[]): WordRow => Object.fromEntries(columns.map((c) => [c.key, '']));

/** A fresh form: empty texts, one empty row per list, nothing ticked. */
export function initialWordValues(fields: readonly WordField[]): WordValues {
    const values: WordValues = {};
    for (const f of fields) {
        if (f.kind === 'list') values[f.key] = [emptyRow(f.columns)];
        else values[f.key] = f.kind === 'yesno' ? false : '';
    }
    return values;
}

/** A list with one more empty row. */
export const withRow = (rows: readonly WordRow[], columns: readonly { key: string }[]): WordRow[] => [...rows, emptyRow(columns)];

/** The values to fill in: every field, a list without its rows that hold nothing. */
export function wordValuesToSend(fields: readonly WordField[], values: WordValues): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
        const v = values[f.key];
        if (f.kind === 'list') out[f.key] = (Array.isArray(v) ? v : []).filter((row) => Object.values(row).some((cell) => cell.trim() !== ''));
        else if (f.kind === 'yesno') out[f.key] = v === true;
        else out[f.key] = typeof v === 'string' ? v : '';
    }
    return out;
}

/** "klant_naam" reads as "Klant naam": a tag is a name typed in a document, the form shows it as a label. */
export function labelOfKey(key: string): string {
    const words = key.replace(/[_.-]+/g, ' ').trim();
    return words ? words[0].toLocaleUpperCase() + words.slice(1) : key;
}
