/**
 * What a person changes in the Speed panel of a model table (the expert fold, and Apply or Dismiss
 * on a proposal). The product chooses indexes by itself (speedLearn.mts); a person may overrule it:
 *
 *   pin      a learned index or a proposal becomes a declared index of the data model (`table.indexes`,
 *            reason "person"), which the product never drops. A partial index cannot be pinned: the
 *            data model declares whole-column indexes only.
 *   remove   a learned index goes at the next refresh and is never learned again for its question; an
 *            index a person declared goes from the data model. An index of a key, of the row id, of
 *            the list order, or one a measure needs, stays.
 *   dismiss  a proposal goes and is not proposed again for its question.
 *   apply    (the action `pin` on a proposed summary table) makes the summary: a new model table through
 *            the model save (summaryCreate.mts), refreshed after its table; the decision keeps its id.
 *
 *   changeSpeed(app, tableId, { action, index? , shape? }, userId)  → { tableId, action, index }
 *
 * Each change is audited (studio_wh_model_speed: the index name and the action).
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { DecisionRow, QuestionLogStore } from '../../stores/studioAppData/questionLog.mts';
import { declaredModelIndexes } from './modelIndexes.mts';
import { assertWarehouse, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';
import { learnedIndexName } from './speedLearn.mts';
import { createSummaryTable, type SummaryWords } from './summaryCreate.mts';
import { summaryDefOf } from './summaryDef.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);

export type SpeedChangeInput = { action: 'pin' | 'remove' | 'dismiss'; index?: string; shape?: string };
export type SpeedChangeDeps = { store: Pick<QuestionLogStore, 'decisionsOf' | 'putDecision'> };

export function realSpeedChangeDeps(): SpeedChangeDeps {
    return { store: (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore() };
}

const notFound = (): Error => new HttpError(404, 'speed_not_found', 'This table has no such index or proposal.');

/** The decision an input names: a learned index by its name, or a shape's decision. */
function decisionOf(decisions: DecisionRow[], tableId: string, input: SpeedChangeInput): DecisionRow | null {
    if (input.shape) return decisions.find((d) => d.shapeHash === input.shape) ?? null;
    if (!input.index) return null;
    return decisions.find((d) => d.index && d.decision !== 'removed' && learnedIndexName(tableId, d.index) === input.index) ?? null;
}

const decidedByPerson = (d: DecisionRow, decision: DecisionRow['decision']) => ({ ...d, decision, decidedBy: 'person' as const });

/** Pin a learned index or a proposal into the data model. */
async function pin(app: ModelApp, model: Obj, t: Obj, d: DecisionRow, deps: ModelDeps): Promise<void> {
    if (!d.index || !['learned', 'proposed'].includes(d.decision)) throw notFound();
    if (d.index.where) throw new HttpError(422, 'speed_pin_partial', 'An index over some of the rows cannot be pinned: the data model declares indexes over whole columns.');
    const columns = d.index.columns;
    const has = (Array.isArray(t.indexes) ? t.indexes.filter(isObject) : [])
        .some((e) => Array.isArray(e.fields) && e.fields.length === columns.length && e.fields.every((f, i) => f === columns[i]));
    if (has) return;
    const next = { ...t, indexes: [...(Array.isArray(t.indexes) ? t.indexes : []), { fields: [...columns] }] };
    await saveOrThrow(app, { ...model, tables: tablesOf(model).map((x) => (x.id === t.id ? next : x)) }, deps);
}

/** The name a declared `table.indexes` entry gets (the same rule the migration uses). */
function entryName(t: Obj, entry: Obj): string | null {
    const alone = { ...t, fields: fieldsOf(t).map((f) => ({ ...f, indexed: false })), indexes: [entry] };
    return declaredModelIndexes(alone)[0]?.name ?? null;
}

/** Remove an index a person declared: its `table.indexes` entry, or the mark on its field. */
async function removeDeclared(app: ModelApp, model: Obj, t: Obj, name: string, deps: ModelDeps): Promise<string[]> {
    const ix = declaredModelIndexes(t).find((x) => x.name === name);
    if (!ix) throw notFound();
    if (ix.reason !== 'person') throw new HttpError(422, 'speed_not_removable', 'This index is kept: a measure or a link of this table needs it.');
    const entries = Array.isArray(t.indexes) ? t.indexes : [];
    const kept = entries.filter((e) => !isObject(e) || entryName(t, e) !== name);
    const fields = kept.length === entries.length && ix.columns.length === 1
        ? fieldsOf(t).map((f) => (f.key === ix.columns[0] && f.indexed === true ? { ...f, indexed: false } : f))
        : fieldsOf(t);
    const next = { ...t, indexes: kept, fields };
    await saveOrThrow(app, { ...model, tables: tablesOf(model).map((x) => (x.id === t.id ? next : x)) }, deps);
    return ix.columns;
}

const sameColumns = (a: string[], b: string[]): boolean => a.length === b.length && a.every((c, i) => c === b[i]);

async function removeIndex(c: { app: ModelApp; model: Obj; t: Obj; tableId: string; decisions: DecisionRow[] }, input: SpeedChangeInput, deps: ModelDeps, speed: SpeedChangeDeps): Promise<void> {
    const d = decisionOf(c.decisions, c.tableId, input);
    if (d && d.decision === 'learned') { await speed.store.putDecision(decidedByPerson(d, 'removed')); return; }
    if (!input.index) throw notFound();
    const columns = await removeDeclared(c.app, c.model, c.t, input.index, deps);
    // A pinned index taken out again is not learned again for its question either.
    for (const p of c.decisions.filter((x) => x.decision === 'pinned' && x.index && !x.index.where && sameColumns(x.index.columns, columns))) {
        await speed.store.putDecision(decidedByPerson(p, 'removed'));
    }
}

/** Apply (pin) or dismiss a decision: an index into the data model, a summary proposal made into its table. */
async function decide(c: { app: ModelApp; model: Obj; t: Obj; tableId: string; decisions: DecisionRow[]; userId: string; words?: SummaryWords }, input: SpeedChangeInput, deps: ModelDeps, speed: SpeedChangeDeps): Promise<void> {
    const d = decisionOf(c.decisions, c.tableId, input);
    if (!d) throw notFound();
    const summary = summaryDefOf(d.detail);
    if (input.action === 'pin' && !summary) {
        await pin(c.app, c.model, c.t, d, deps);
        await speed.store.putDecision(decidedByPerson(d, 'pinned'));
        return;
    }
    if (d.decision !== 'proposed') throw notFound();
    if (input.action !== 'pin' || !summary) { await speed.store.putDecision(decidedByPerson(d, 'dismissed')); return; }
    const made = await createSummaryTable(c.app, c.tableId, summary, { userId: c.userId, words: c.words }, deps);
    await speed.store.putDecision({ ...decidedByPerson(d, 'pinned'), detail: { ...(d.detail ?? {}), madeTable: made.tableId } });
}

export async function changeSpeed(
    app: ModelApp, tableId: string, input: SpeedChangeInput, userId: string,
    { model: deps = realModelDeps(), speed = realSpeedChangeDeps(), words }: { model?: ModelDeps; speed?: SpeedChangeDeps; words?: SummaryWords } = {},
): Promise<{ tableId: string; action: string; index: string | null }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const decisions = await speed.store.decisionsOf(app.id, tableId);
    if (input.action === 'remove') {
        await removeIndex({ app, model, t, tableId, decisions }, input, deps, speed);
    } else {
        await decide({ app, model, t, tableId, decisions, userId, words }, input, deps, speed);
    }
    const index = input.index ?? null;
    await deps.audit('studio_wh_model_speed', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, action: input.action, index: index ?? input.shape ?? '' });
    return { tableId, action: input.action, index };
}
