/**
 * The column panel of the query editor, without React: which rows a person types a result for, the
 * examples the server gets, and the request the one AI button drafts in the chat. The examples that
 * go to the chat leave out every personal column: what a person typed for one stays on this screen
 * and goes only to the server's own search, which no model reads.
 */
import type { ColumnExample } from '@/api/studioWarehouseModels';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;
type Value = string | number | boolean | null;

/** Rows of the step a person gives a result for. */
const EXAMPLE_ROWS = 5;
/** Columns of the step shown beside each row. */
export const SHOWN_COLUMNS = 6;

/** A cell as a value of an example: a number, a text, a flag or null; anything else as its JSON. */
export function valueOf(v: unknown): Value {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
    return JSON.stringify(v);
}

/** The rows a person may give a result for: the first rows of the step. */
export function exampleRows<R extends Record<string, unknown>>(rows: readonly R[]): R[] {
    return rows.slice(0, EXAMPLE_ROWS);
}

/** The examples: a row with a result typed for it, its values as they are on the screen, of the columns the panel shows (`keys`) only. */
export function typedExamples(rows: ReadonlyArray<Record<string, unknown>>, wanted: Readonly<Record<number, string>>, keys?: readonly string[]): ColumnExample[] {
    return exampleRows(rows)
        .map((r, i) => ({ values: Object.fromEntries(Object.entries(r).filter(([k]) => !keys || keys.includes(k)).map(([k, v]) => [k, valueOf(v)])), output: wanted[i] ?? '' }))
        .filter((e) => e.output.trim() !== '');
}

/** The suggestions worth showing: those that give every result typed (at most three), or else the one that comes closest. */
export function worthShowing<S extends { matched: number; of: number }>(suggestions: readonly S[]): S[] {
    const full = suggestions.filter((s) => s.matched === s.of);
    return full.length ? full.slice(0, 3) : suggestions.slice(0, 1);
}

const quoteText = (v: Value): string => (typeof v === 'string' ? JSON.stringify(v) : String(v));

/** One example as a line of the request: the values of its columns, then the result wanted; personal columns left out. */
function exampleLine(e: ColumnExample, personal: ReadonlySet<string>): string {
    const values = Object.entries(e.values).filter(([k, v]) => !personal.has(k) && v !== null).map(([k, v]) => `${k} = ${quoteText(v)}`).join(', ');
    return `- ${values} → ${JSON.stringify(e.output)}`;
}

export interface AskInput { name: string; table: string; step: number; description: string; examples: readonly ColumnExample[]; personal: ReadonlySet<string> }

/** The request the AI button drafts for the chat; the person reads it and sends it themselves. */
export function askText(t: T, i: AskInput): string {
    const head = t('studio_query.words.ask', 'Add a column "{name}" to "{table}" after step {n}: {description}', { name: i.name.trim() || '…', table: i.table, n: i.step, description: i.description.trim() });
    const shown = i.examples.filter((e) => Object.entries(e.values).some(([k, v]) => !i.personal.has(k) && v !== null));
    if (!shown.length) return head;
    return [head, t('studio_query.words.examples', 'Examples (the values of the row, then the result I want):'), ...shown.map((e) => exampleLine(e, i.personal))].join('\n');
}

/** The personal columns among the ones shown, for the note that they stay out of the request. */
export function personalAmong(shown: readonly string[], personal: ReadonlySet<string>): string[] {
    return shown.filter((k) => personal.has(k));
}

const NO_COLUMN = ' is not a column at this step';
const NO_FUNCTION = '() is not a function here';

/** The server's sentence about a formula, in the person's language for the two mistakes a typed formula most often has. */
export function formulaProblem(t: T, sentence: string): string {
    const noColumn = sentence.indexOf(NO_COLUMN);
    if (noColumn > 0 && sentence.startsWith('"')) return t('studio_query.formula.no_column', '{name} is not a column of this step.', { name: sentence.slice(0, noColumn) });
    const noFunction = sentence.indexOf(NO_FUNCTION);
    if (noFunction > 0) return t('studio_query.formula.no_function', '{name}() is not a function you can use here.', { name: sentence.slice(0, noFunction) });
    return sentence;
}
