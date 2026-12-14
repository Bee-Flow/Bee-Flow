/**
 * A summary table made from a proposal (core/dataEngine/measures/summaryTables.mts says what one is):
 * a new model table that reads the table it summarises, cuts its date to a period when the proposal
 * names one, and groups by the proposal's columns, with every total the measures of that table need:
 *
 *   rows        count()        always
 *   sum_<f>     sum(f)         a total of f, and the total of an average of f
 *   count_<f>   count(f)       a count of f, and the count of an average of f
 *   min_<f>, max_<f>           the lowest and highest of f
 *
 * A split column keeps its field (key, name, type, link), the date column takes the field's type. It
 * refreshes after the table it reads (`refresh: "after_upstream"`), is marked `summary: true`, and starts
 * with the owner's access, like every new model table (modelAccess.mts): a measure reads it under its
 * own table's access (summaryChoice.mts), so nobody reads it directly unless the owner gives a role access.
 *
 *   summaryTableFor(model, baseId, def)   pure: the table, or an HttpError for a proposal that no longer fits
 *   createSummaryTable(app, baseId, def, userId, deps)   saved through the model save, audited, first refresh queued
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { isCalc, measuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { SUMMARY_LEVELS } from '../../core/dataEngine/measures/summaryTables.mts';
import { isPicture } from '../../core/dataEngine/measures/measureTime.mts';
import { lockedModelAccess } from './modelAccess.mts';
import { afterTableCreated, freshKey, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';
import { MAX_SUMMARY_BY, SUMMARY_SPLIT_TYPES, type SummaryDef } from './summaryDef.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const { newTableId, newFieldId } = nodeRequire('../../core/dataEngine/dataModel/ids') as { newTableId: () => string; newFieldId: () => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

const DATE_TYPES = new Set(['date', 'datetime']);

/** A key for a new column from a prefix and a field key, within the column key's length. */
const colKey = (prefix: string, key: string): string => `${prefix}_${key}`.slice(0, 63);

/** The folds of a summary one measure needs: an average a total and a count, the others their own. */
const FOLDS: Readonly<Record<string, readonly string[]>> = Object.freeze({ sum: ['sum'], avg: ['sum', 'count'], count: ['count'], min: ['min'], max: ['max'] });

/** The field a plain measure of `base` folds, with the folds it needs; null for one a summary cannot hold. */
function measureFolds(m: Obj, base: Obj): { f: Obj; folds: readonly string[] } | null {
    const agg = isObject(m.agg) ? m.agg : {};
    if (isCalc(m) || (m.table !== base.id && m.table !== base.key) || typeof agg.expr === 'string' || agg.orderBy !== undefined || agg.per !== undefined || m.asOf !== undefined) return null;
    const f = typeof agg.field === 'string' ? fieldsOf(base).find((x) => x.key === agg.field || x.id === agg.field) : undefined;
    const folds = Object.hasOwn(FOLDS, str(agg.fn)) ? FOLDS[str(agg.fn)] : null;
    return f && folds ? { f, folds } : null;
}

/** The aggregates the base measures of `base` need, by column key (the header), with each column's type. */
export function aggregatesFor(model: unknown, base: Obj, taken: Set<string>): Array<{ key: string; text: string; type: string; name: string }> {
    const out = new Map<string, { key: string; text: string; type: string; name: string }>([['rows', { key: 'rows', text: 'count()', type: 'number', name: 'count()' }]]);
    const add = (fn: string, f: Obj): void => {
        let key = colKey(fn, str(f.key));
        while (taken.has(key) && !out.has(key)) key = `${key}_n`.slice(0, 63);
        if (out.has(key)) return;
        const type = fn === 'min' || fn === 'max' ? str(f.type, 'number') : 'number';
        out.set(key, { key, text: `${fn}(${str(f.key)})`, type, name: `${fn}(${str(f.name, str(f.key))})` });
    };
    for (const m of measuresOf(model)) {
        const need = measureFolds(m as Obj, base);
        for (const fn of need?.folds ?? []) add(fn, (need as { f: Obj }).f);
    }
    return [...out.values()];
}

const refused = (message: string): Error => new HttpError(422, 'summary_unfit', message);

type DateCol = { field: string; level: string; col: string; type: string; name: string };

/** The splits and the date of a proposal, checked against its table now; an HttpError for one that no longer fits. */
function checkedDef(base: Obj, def: SummaryDef): { by: Obj[]; date: DateCol | null } {
    const fieldOf = (k: string): Obj | undefined => fieldsOf(base).find((f) => f.key === k);
    const keys = [...new Set(def.by)];
    const by = keys.map(fieldOf).filter((f): f is Obj => !!f);
    if (keys.length > MAX_SUMMARY_BY || by.length !== keys.length) throw refused('A column of this summary is no longer a field of its table.');
    if (by.some((f) => !SUMMARY_SPLIT_TYPES.has(str(f.type, 'text')))) throw refused('A summary splits by plain values only, not by a link, a file or a list.');
    if (!def.date) return { by, date: null };
    const { field, level } = def.date;
    const f = fieldOf(field);
    if (!f || !DATE_TYPES.has(str(f.type)) || !SUMMARY_LEVELS.includes(level) || keys.includes(field)) throw refused('The date of this summary is no longer a date field of its table.');
    return { by, date: { field, level, col: colKey(field, level), type: str(f.type), name: `${str(f.name, field)} (${level})` } };
}

/** A split column: the base field as it is (its key, name, type and link), without its id, index or access. */
function keptField(f: Obj): Obj {
    const { id: _id, indexed: _ix, indexReason: _r, access: _a, ...rest } = f;
    return { ...rest, id: newFieldId() };
}

/** The summary table of a proposal over model table `baseId` (pure; see the header). */
export function summaryTableFor(model: unknown, baseId: string, def: SummaryDef, words: SummaryWords = ENGLISH_WORDS): Obj {
    const base = tablesOf(model).find((t) => t.id === baseId && isModelTable(t));
    if (!base) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    if (isPicture(base)) throw refused('A picture in time keeps one picture per period; its periods do not add up, so it has no summary.');
    const { by, date } = checkedDef(base, def);
    const byKeys = by.map((f) => str(f.key));
    const dateCols = date ? [date.col] : [];
    const aggs = aggregatesFor(model, base, new Set([...byKeys, ...dateCols]));
    const steps: Obj[] = [
        { from: str(base.id) },
        ...(date ? [{ derive: { [date.col]: `date_trunc('${date.level}', ${date.field})` } }] : []),
        { group: { by: [...byKeys, ...dateCols], aggregates: Object.fromEntries(aggs.map((a) => [a.key, a.text])) } },
    ];
    const fields: Obj[] = [
        ...by.map(keptField),
        ...(date ? [{ id: newFieldId(), key: date.col, name: date.name, type: date.type }] : []),
        ...aggs.map((a) => ({ id: newFieldId(), key: a.key, name: a.name, type: a.type })),
    ];
    const levels = date ? [date.level] : [];
    const parts = [...levels.map((l) => words.levels[l] ?? l), ...by.map((f) => str(f.name, str(f.key)))];
    const name = `${str(base.name, str(base.key))} · ${parts.join(' × ') || words.total}`.slice(0, 120);
    return {
        id: newTableId(), key: freshKey(model as Obj, `${str(base.key)}_by_${[...levels, ...byKeys].join('_')}`),
        name, layer: 'model', access: lockedModelAccess(),
        recipe: { steps, refresh: 'after_upstream', summary: true }, fields,
    };
}

/** The words in a summary table's name: "Orders · month × region", or "Orders · total" without a split. */
export type SummaryWords = { total: string; levels: Record<string, string> };

const ENGLISH_WORDS: SummaryWords = { total: 'total', levels: {} };

/** The name words in the reader's language, from the dictionary (English where a key has no translation). */
export async function summaryWordsFor(locale: string, translate?: (locale: string, key: string) => Promise<string>): Promise<SummaryWords> {
    const t = translate ?? (nodeRequire('../../i18n/translate.js') as { translate: (l: string, k: string) => Promise<string> }).translate;
    const levels: Record<string, string> = {};
    for (const l of SUMMARY_LEVELS) levels[l] = await t(locale, `studio_speed.level.${l}`);
    return { total: await t(locale, 'studio_speed.summary_total'), levels };
}

/** Save a new summary table through the model save, audit it, and queue its first refresh. */
export async function createSummaryTable(app: ModelApp, baseId: string, def: SummaryDef, who: { userId: string; words?: SummaryWords }, deps: ModelDeps): Promise<{ tableId: string; jobId: string }> {
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const table = summaryTableFor(model, baseId, def, who.words);
    await saveOrThrow(app, { ...model, tables: [...tablesOf(model), table] }, deps);
    return afterTableCreated(app, { tableId: String(table.id), rawId: baseId }, who.userId, deps);
}
