/**
 * The steps on columns and shape as sentences (keep, rename, read as another type, month columns to
 * rows, values to columns, a column with conditions, sort), and the answer of a merge to "which rows do you want to
 * keep?". stepText (modelTablesModel.ts) asks here first for these kinds.
 */
import { timeStepText } from './timeStepText';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function retypePhrase(column: string, target: unknown, t: T): string {
    const o = isObject(target) ? target : {};
    const to = String(o.to ?? '');
    const words: Record<string, string> = {
        number: o.decimal === '.' ? t('studio_query.step.retype_number_point', '{column} as a number (point as decimal sign)', { column }) : t('studio_query.step.retype_number_comma', '{column} as a number (comma as decimal sign)', { column }),
        date: t('studio_query.step.retype_date', '{column} as a date', { column }),
        datetime: t('studio_query.step.retype_datetime', '{column} as a date and time', { column }),
        bool: t('studio_query.step.retype_bool', '{column} as yes or no', { column }),
        text: t('studio_query.step.retype_text', '{column} as text', { column }),
    };
    return words[to] ?? column;
}

function unpivotText(body: Record<string, unknown>, t: T): string {
    const values = { n: listOf(body.columns).length, name: String(body.name ?? ''), value: String(body.value ?? '') };
    return body.year === undefined
        ? t('studio_query.step.unpivot', 'Turn {n} columns into rows: {name} and {value}', values)
        : t('studio_query.step.unpivot_year', 'Turn {n} month columns of {year} into rows: {name} and {value}', { ...values, year: String(body.year) });
}

/** The words of a way a step turning values into columns combines them ("Total", "Count", …). */
export function pivotFnText(fn: string, t: T): string {
    const words: Record<string, string> = {
        sum: t('studio_steps.fn.sum', 'Total'),
        count: t('studio_steps.fn.count', 'Count'),
        min: t('studio_steps.fn.min', 'Lowest'),
        max: t('studio_steps.fn.max', 'Highest'),
        first: t('studio_steps.fn.first', 'First'),
    };
    return Object.hasOwn(words, fn) ? words[fn] : fn;
}

/** Values to columns: "Turn the values of quarter into the columns q1, q2: total of amount, one row per region". */
function pivotText(body: Record<string, unknown>, t: T): string {
    const names = (Array.isArray(body.columns) ? body.columns.filter(isObject) : []).map((c) => String(c.name ?? ''));
    return t('studio_steps.step.pivot', 'Turn the values of {column} into the columns {names}: {fn} of {value}, one row per {by}', {
        column: String(body.column ?? ''), names: names.join(', '), fn: pivotFnText(String(body.fn ?? ''), t).toLowerCase(), value: String(body.value ?? ''), by: listOf(body.by).join(', '),
    });
}

function conditionalText(body: Record<string, unknown>, t: T): string {
    const cases = Array.isArray(body.cases) ? body.cases.filter(isObject) : [];
    const parts = cases.map((c) => t('studio_query.step.conditional_case', '{then} when {when}', { then: String(c.then ?? ''), when: String(c.when ?? '') }));
    const text = body.else === undefined ? parts.join('; ') : t('studio_query.step.conditional_else', '{cases}, else {else}', { cases: parts.join('; '), else: String(body.else) });
    return t('studio_query.step.conditional', 'New column {name}: {text}', { name: String(body.name ?? ''), text });
}

function sortText(body: unknown, t: T): string {
    const terms = (Array.isArray(body) ? body.filter(isObject) : []).map((s) => (s.desc === true
        ? t('studio_query.step.sort_desc', '{column}, highest first', { column: String(s.column ?? '') })
        : t('studio_query.step.sort_asc', '{column}, lowest first', { column: String(s.column ?? '') })));
    return t('studio_query.step.sort', 'Sort the preview by {terms}', { terms: terms.join(', ') });
}

/** A table of things: "One row per code, the newest by at; rows without one go under Unknown product". */
function entityText(body: Record<string, unknown>, t: T): string {
    const values = { key: listOf(body.key).join(', '), order: String(body.order ?? '') };
    const rule = body.rule === 'common' ? t('studio_split.step.common', 'One row per {key}, the most common values', values)
        : body.rule === 'first' ? t('studio_split.step.first', 'One row per {key}, the first row', values)
            : t('studio_split.step.newest', 'One row per {key}, the newest by {order}', values);
    return body.unknown === undefined ? rule : `${rule}${t('studio_split.step.unknown', '; rows without one go under {label}', { label: String(body.unknown) })}`;
}

/** A step of one of these kinds as a sentence, or null for another kind. */
export function columnStepText(kind: string, body: unknown, t: T): string | null {
    if (kind === 'keep') return t('studio_query.step.keep', 'Keep {n} columns: {names}', { n: listOf(body).length, names: listOf(body).join(', ') });
    if (kind === 'sort') return sortText(body, t);
    if (kind === 'window' || kind === 'picture') return timeStepText(kind, body, t);
    if (!isObject(body)) return null;
    if (kind === 'rename') return t('studio_query.step.rename', 'Rename {pairs}', { pairs: Object.entries(body).map(([from, to]) => t('studio_query.step.rename_pair', '{from} to {to}', { from, to: String(to) })).join(', ') });
    if (kind === 'retype') return t('studio_query.step.retype', 'Read {columns}', { columns: Object.entries(body).map(([column, target]) => retypePhrase(column, target, t)).join(', ') });
    if (kind === 'unpivot') return unpivotText(body, t);
    if (kind === 'pivot') return pivotText(body, t);
    if (kind === 'conditional') return conditionalText(body, t);
    if (kind === 'entity') return entityText(body, t);
    return null;
}

/** What a merge keeps, as the end of its sentence (nothing for the default: every row here). */
export function joinRowsSuffix(rows: unknown, t: T): string {
    if (rows === 'matched') return t('studio_query.step.join_matched', '; only the rows with a match');
    if (rows === 'unmatched') return t('studio_query.step.join_unmatched', '; only the rows without a match');
    if (rows === 'both') return t('studio_query.step.join_both', '; with the rows there without a match');
    return '';
}
