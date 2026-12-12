/**
 * Links from a model table (dataModel/modelLinkValidate.mts): the check before one is saved, and the
 * save. Both the app owner's, like every model table route (routes/studioWarehouse.mts).
 *
 *   checkLink(app, tableId, { field, toTable, toField })
 *       how well the column matches the other table, read from the live tables of the app's schema:
 *       rows, the ones that find a row (matched), the ones that do not (unmatched; `empty` of them
 *       carry no key), rows and repeated keys of the other side, and whether the column itself is
 *       unique there (a link of one to one). `tidy`: when trimming spaces and folding case on both
 *       sides would match more rows, how many, with the steps that would do it as a proposal (a
 *       derived column `<field>_tidy` in each model table whose values change; a text column only).
 *       `sample`: up to 10 unmatched values with their rows, most frequent first, only when neither
 *       column holds a person's value (personalKeys.mts); otherwise null and the counts alone.
 *   saveLink(app, tableId, { field, toTable, toField } | { field, remove: true })
 *       the field becomes a link (`type: "relation"`, `relation: { table, on, fk: false }`) and is
 *       indexed for it (reason "link", modelIndexes.mts) unless a person indexed it already; removed,
 *       it is the plain column of its recipe again. Audited (`studio_wh_model_link`). The column
 *       keeps its values, so nothing is refreshed.
 *   modelWithLink(model, tableId, input)
 *       the same change on a data model in memory, unsaved: saveLink uses it, and "Make this a model"
 *       (modelPlan.mts) links the fact table to each new table of things before its one save.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { assertWarehouse, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';
import { personalFieldsOf } from './personalKeys.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** At most this many unmatched values are shown. */
export const LINK_SAMPLE = 10;
const COLUMNLESS = new Set(['lookup', 'rollup', 'computed']);

export type LinkInput = { field: string; toTable: string; toField: string };
export type TidyStep = { tableId: string; column: string; step: Record<string, unknown> };
export type LinkCheck = {
    rows: number; matched: number; unmatched: number; empty: number;
    targetRows: number; duplicateKeys: number;
    /** Every filled value of the column occurs once: a link of one to one. */
    oneToOne: boolean;
    tidy: { matched: number; steps: TidyStep[]; otherSide: boolean } | null;
    sample: Array<{ value: string; rows: number }> | null;
    personal: boolean;
};

type Resolved = { model: Obj; from: Obj; field: Obj; to: Obj; toField: Obj };

function notFound(message: string): Error {
    return new HttpError(404, 'table_not_found', message);
}

function stored(f: Obj | undefined): f is Obj {
    return !!f && !COLUMNLESS.has(str(f.type)) && !(f.type === 'relation' && isObject(f.relation) && f.relation.many === true);
}

/** The model table, its field, and the table and field it would link to; an HttpError says what is wrong. */
function resolve(model: Obj | null, tableId: string, input: LinkInput): Resolved {
    const from = tablesOf(model).find((t) => t.id === tableId && isModelTable(t));
    if (!model || !from) throw notFound('This app has no model table with that id.');
    const field = fieldsOf(from).find((f) => f.key === input.field);
    if (!stored(field)) throw new HttpError(422, 'link_invalid', `"${input.field}" is no column of this model table.`);
    const to = tablesOf(model).find((t) => t.id === input.toTable || t.key === input.toTable);
    if (!to || isRawTable(to) || (to.source !== undefined && to.source !== null)) {
        throw new HttpError(422, 'link_invalid', 'A link points at a model table or an app table of this app.');
    }
    const toField = fieldsOf(to).find((f) => f.key === input.toField);
    if (!stored(toField)) throw new HttpError(422, 'link_invalid', `"${input.toField}" is no column of "${str(to.name) || str(to.key)}".`);
    return { model, from, field, to, toField };
}

const textOf = (col: string): string => `CAST(${qi(col)} AS TEXT)`;
const tidyOf = (v: string): string => `upper(btrim(${v}))`;

/** The counts of one statement (the header); no value of a row leaves it. */
function countsSql(r: Resolved): string {
    const m = `SELECT ${textOf(str(r.field.key))} AS v FROM ${qi(str(r.from.key))}`;
    const o = `SELECT ${textOf(str(r.toField.key))} AS v FROM ${qi(str(r.to.key))} WHERE ${qi(str(r.toField.key))} IS NOT NULL`;
    return `WITH m AS (${m}), o AS (${o}), ok AS (SELECT DISTINCT v FROM o), okt AS (SELECT DISTINCT ${tidyOf('v')} AS v FROM o) SELECT`
        + ' (SELECT count(*) FROM m) AS rows,'
        + " (SELECT count(*) FROM m WHERE v IS NULL OR v = '') AS empty,"
        + ' (SELECT count(*) FROM m WHERE v IN (SELECT v FROM ok)) AS matched,'
        + ` (SELECT count(*) FROM m WHERE btrim(v) <> '' AND ${tidyOf('v')} IN (SELECT v FROM okt)) AS tidy_matched,`
        + ' (SELECT count(*) FROM o) AS target_rows,'
        + ' (SELECT count(*) FROM (SELECT v FROM o GROUP BY v HAVING count(*) > 1) AS d) AS duplicate_keys,'
        + " (SELECT count(*) - count(DISTINCT v) FROM m WHERE v IS NOT NULL AND v <> '') AS repeats,"
        + ` (SELECT count(*) FROM m WHERE v IS NOT NULL AND v <> ${tidyOf('v')}) AS from_untidy,`
        + ` (SELECT count(*) FROM o WHERE v <> ${tidyOf('v')}) AS to_untidy`;
}

function sampleSql(r: Resolved): string {
    return `WITH m AS (SELECT ${textOf(str(r.field.key))} AS v FROM ${qi(str(r.from.key))}),`
        + ` ok AS (SELECT DISTINCT ${textOf(str(r.toField.key))} AS v FROM ${qi(str(r.to.key))} WHERE ${qi(str(r.toField.key))} IS NOT NULL)`
        + ` SELECT v AS value, count(*) AS n FROM m WHERE v IS NOT NULL AND v <> '' AND v NOT IN (SELECT v FROM ok) GROUP BY v ORDER BY n DESC, v LIMIT ${LINK_SAMPLE}`;
}

/** A name for a derived column, not yet a column of the table. */
function freeColumn(t: Obj, base: string): string {
    const taken = new Set(fieldsOf(t).map((f) => str(f.key)));
    let name = `${base}_tidy`;
    for (let n = 2; taken.has(name); n += 1) name = `${base}_tidy_${n}`;
    return name;
}

/** The steps of the tidy-up proposal: a derived column in each model table whose text values change. */
function tidySteps(r: Resolved, counts: Obj): { steps: TidyStep[]; otherSide: boolean } {
    const steps: TidyStep[] = [];
    let otherSide = false;
    const sides: Array<[Obj, Obj, unknown]> = [[r.from, r.field, counts.from_untidy], [r.to, r.toField, counts.to_untidy]];
    for (const [t, f, untidy] of sides) {
        if (Number(untidy) <= 0) continue;
        if (!isModelTable(t) || f.type !== 'text') { otherSide = true; continue; }
        const column = freeColumn(t, str(f.key));
        steps.push({ tableId: str(t.id), column, step: { derive: { [column]: `upper(trim(${str(f.key)}))` } } });
    }
    return { steps, otherSide };
}

function personalOf(r: Resolved): boolean {
    return !!personalFieldsOf(r.model, r.from)[str(r.field.key)] || !!personalFieldsOf(r.model, r.to)[str(r.toField.key)];
}

export async function checkLink(app: ModelApp, tableId: string, input: LinkInput, deps: ModelDeps = realModelDeps()): Promise<LinkCheck> {
    await assertWarehouse(app, deps);
    const r = resolve(await deps.getModel(app), tableId, input);
    const counts = (await deps.read(app, countsSql(r), []))[0] ?? {};
    const n = (k: string): number => Number(counts[k] ?? 0);
    const personal = personalOf(r);
    const tidy = n('tidy_matched') > n('matched') ? { matched: n('tidy_matched'), ...tidySteps(r, counts) } : null;
    const sample = personal ? null : (await deps.read(app, sampleSql(r), [])).map((row) => ({ value: String(row.value), rows: Number(row.n) }));
    return {
        rows: n('rows'), matched: n('matched'), unmatched: n('rows') - n('matched'), empty: n('empty'),
        targetRows: n('target_rows'), duplicateKeys: n('duplicate_keys'), oneToOne: n('repeats') === 0,
        tidy, sample, personal,
    };
}

/** The field of a model table as a link, or as the plain column of its recipe again. */
function linkedField(model: Obj, from: Obj, field: Obj, link: { to: Obj; on: string } | null): Obj {
    if (link) {
        const index = field.indexed === true ? {} : { indexed: true, indexReason: 'link' };
        return { ...field, type: 'relation', relation: { table: str(link.to.id), on: link.on, fk: false }, ...index };
    }
    const col = planRecipe(model, from).output.find((c) => c.key === field.key);
    const plain: Obj = { ...field, type: !col || col.type === 'any' ? 'text' : col.type };
    delete plain.relation;
    if (plain.indexReason === 'link') { delete plain.indexed; delete plain.indexReason; }
    return plain;
}

export type SaveLinkInput = { field: string; toTable?: string; toField?: string; remove?: boolean };

/**
 * The model with the field of a model table as a link (or, with `remove`, the plain column again),
 * and the table it links to; validated when it is saved. Throws an HttpError for a link that cannot be.
 */
export function modelWithLink(model: Obj | null, tableId: string, input: SaveLinkInput): { model: Obj; toTable: string | null } {
    let next: Obj;
    let toTable: string | null = null;
    if (input.remove === true) {
        const from = tablesOf(model).find((t) => t.id === tableId && isModelTable(t));
        if (!model || !from) throw notFound('This app has no model table with that id.');
        const field = fieldsOf(from).find((f) => f.key === input.field && f.type === 'relation');
        if (!field) throw new HttpError(422, 'link_invalid', `"${input.field}" is no link of this model table.`);
        next = { ...from, fields: fieldsOf(from).map((f) => (f === field ? linkedField(model, from, f, null) : f)) };
    } else {
        if (!input.toTable || !input.toField) throw new HttpError(422, 'link_invalid', 'A link names the table and the field it matches on.');
        const r = resolve(model, tableId, { field: input.field, toTable: input.toTable, toField: input.toField });
        toTable = str(r.to.id);
        next = { ...r.from, fields: fieldsOf(r.from).map((f) => (f === r.field ? linkedField(r.model, r.from, f, { to: r.to, on: str(r.toField.key) }) : f)) };
    }
    return { model: { ...(model as Obj), tables: tablesOf(model).map((t) => (t.id === tableId ? next : t)) }, toTable };
}

export async function saveLink(app: ModelApp, tableId: string, input: SaveLinkInput, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; field: string; linked: boolean }> {
    await assertWarehouse(app, deps);
    const made = modelWithLink(await deps.getModel(app), tableId, input);
    await saveOrThrow(app, made.model, deps);
    await deps.audit('studio_wh_model_link', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, field: input.field, toTable: made.toTable, removed: input.remove === true });
    return { tableId, field: input.field, linked: input.remove !== true };
}
