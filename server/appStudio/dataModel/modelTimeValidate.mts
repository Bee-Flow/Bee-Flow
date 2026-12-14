/**
 * App Studio data model: the words of time and pairs on a model table.
 *
 *   history   { columns: [...], changedOn? }  "keep history" of columns of a table of things
 *             (warehouse/modelHistory.mts): only on a table whose recipe has an entity step; 1 to
 *             MAX_TRACKED fields of the table that are no key of the thing. `changedOn` names a date
 *             column of the rows the things are made from (the step before the entity step); with it
 *             the first refresh backfills the history, so the key columns of the thing must be fields
 *             of the table too (the backfill finds each thing by them)
 *   picture   a recipe step (recipeSteps/picture.mts) that may only be the last step, once, and whose
 *             table declares the date field `period` (the refresh lays each period's rows by it)
 *   bridge    true: a table in between, one row per pair (a customer in a segment). Exactly two links
 *             (relation fields) to two different tables; a measure may then cross it
 *             (measures/measurePaths.mts) and counts each row of its own table once per group.
 *
 * Silent for a table without them. LAYER: appStudio/dataModel, pure.
 */

import { PICTURE_PERIOD } from '../../core/dataEngine/recipeSteps/picture.mts';
import { columnsBeforeEntity, entityStepIndex } from '../warehouse/modelHistory.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export const MAX_TRACKED = 20;
const DATE_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'any']);

const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);
const stepsOf = (t: Obj): unknown[] => (isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : []);
const kindOf = (s: unknown): string | null => (isObject(s) && Object.keys(s).length === 1 ? Object.keys(s)[0] : null);

function historyErrors(model: unknown, t: Obj, where: string): string[] {
    const h = t.history;
    if (h === undefined || h === null) return [];
    if (!isObject(h) || Object.keys(h).some((k) => k !== 'columns' && k !== 'changedOn')) return [`${where}.history must be { columns: [ … ], changedOn? }`];
    const at = entityStepIndex(t);
    if (at < 0) return [`${where}.history: only a table of things (one row per key, made by an entity step) keeps history`];
    const key = ((stepsOf(t)[at] as Obj).entity as Obj).key;
    const keyCols = Array.isArray(key) ? key.map(String) : [];
    const cols = h.columns;
    if (!Array.isArray(cols) || cols.length < 1 || cols.length > MAX_TRACKED || new Set(cols).size !== cols.length) return [`${where}.history.columns must list 1 to ${MAX_TRACKED} different fields`];
    const fields = new Set(fieldsOf(t).map((f) => String(f.key)));
    const out = cols.flatMap((c) => trackedErrors(c, fields, keyCols, where));
    if (h.changedOn !== undefined && h.changedOn !== null) out.push(...changedOnErrors(model, t, { changedOn: h.changedOn, cols: cols as unknown[], keyCols, fields }, where));
    return out;
}

function trackedErrors(c: unknown, fields: ReadonlySet<string>, keyCols: readonly string[], where: string): string[] {
    if (typeof c !== 'string' || !fields.has(c)) return [`${where}.history.columns names ${JSON.stringify(c)}, no field of the table`];
    return keyCols.includes(c) ? [`${where}.history.columns names "${c}", which identifies the thing: it never changes`] : [];
}

/** The change date: a date column of the rows the things are made from, with the key and the tracked columns there too. */
function changedOnErrors(model: unknown, t: Obj, h: { changedOn: unknown; cols: unknown[]; keyCols: readonly string[]; fields: ReadonlySet<string> }, where: string): string[] {
    const out: string[] = [];
    const before = columnsBeforeEntity(model, t);
    const col = before.find((c) => c.key === h.changedOn);
    if (!col || !DATE_TYPES.has(col.type)) out.push(`${where}.history.changedOn must name a date column of the rows the things are made from`);
    if (h.keyCols.some((k) => !h.fields.has(k))) out.push(`${where}.history.changedOn: the history is backfilled by the key of the thing, so its key columns must be fields of the table`);
    if (h.cols.some((c) => !before.some((b) => b.key === c))) out.push(`${where}.history.changedOn: every column with history must be a column of the rows the things are made from`);
    return out;
}

function pictureErrors(t: Obj, where: string): string[] {
    const steps = stepsOf(t);
    const at = steps.map(kindOf).reduce<number[]>((acc, k, i) => (k === 'picture' ? [...acc, i] : acc), []);
    if (!at.length) return [];
    if (at.length > 1 || at[0] !== steps.length - 1) return [`${where}.recipe: a picture in time is the last step, and there is one`];
    const period = fieldsOf(t).find((f) => f.key === PICTURE_PERIOD);
    return period && period.type === 'date' ? [] : [`${where}: a picture in time keeps the date field "${PICTURE_PERIOD}"`];
}

function bridgeErrors(t: Obj, where: string): string[] {
    if (t.bridge === undefined || t.bridge === null || t.bridge === false) return [];
    if (t.bridge !== true) return [`${where}.bridge is true or absent`];
    const links = fieldsOf(t).filter((f) => f.type === 'relation' && isObject(f.relation) && f.relation.many !== true);
    const targets = new Set(links.map((f) => String((f.relation as Obj).table)));
    return links.length === 2 && targets.size === 2 && !targets.has(String(t.id))
        ? [] : [`${where}: a table in between links to exactly two other tables, one link each`];
}

/** The errors of history, a picture and a table in between on a model table. */
export function modelTimeErrors(model: unknown, t: Obj, where: string): string[] {
    return [...historyErrors(model, t, where), ...pictureErrors(t, where), ...bridgeErrors(t, where)];
}
