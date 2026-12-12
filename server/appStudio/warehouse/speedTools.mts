/**
 * The assistant's two speed tools on a model table (builderTools/tools/app_table_speed.js and
 * app_propose_speed.js), on the Data pack's menu of the model table view (dataPack/dataPackView.mts):
 *
 *   speedTool         the Speed panel read compactly: rows, the budget, the indexes and why, the slow
 *                     questions with what was done, the proposals and what was left alone. Shapes and
 *                     column names only: no value of a row is ever read.
 *   proposeSpeedTool  a proposal of an index (columns, at most three; optionally over the rows where one
 *                     column is empty or not), or of a summary table (`summary: { by, date? }`, with its
 *                     estimated rows from the statistics: speedSummary.mts). Nothing is built: the proposal
 *                     waits in the Speed panel, where the person applies or dismisses it. Its answer is a
 *                     few numbers.
 *
 * Both are the owner's (a builder's turn is refused, as every warehouse tool), behind the warehouse gate.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { QuestionLogStore } from '../../stores/studioAppData/questionLog.mts';
import { isBuilderTurn, ownerOnlyRefusal } from '../builderTools/builderTurnRights.mts';
import { modelSpeedView, type DecisionView, type ShapeView, type SpeedView } from './modelSpeed.mts';
import { realModelDeps, type ModelDeps } from './modelTables.mts';
import { SUMMARY_LEVELS } from '../../core/dataEngine/measures/summaryTables.mts';
import { columnStatsWith } from './speedLearn.mts';
import { estimateRows } from './speedSummary.mts';
import { MAX_SUMMARY_BY, SUMMARY_SPLIT_TYPES, type SummaryDef } from './summaryDef.mts';
import { appOf, gateOf, toolDeps, type Draft, type ToolDeps } from './toolDeps.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface SpeedToolDeps {
    store(): Pick<QuestionLogStore, 'shapesOf' | 'decisionsOf' | 'putDecision'>;
    modelDeps(draft: Draft, tools: ToolDeps): ModelDeps;
}

export const speedToolDeps: SpeedToolDeps = {
    store: () => (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore(),
    modelDeps: (draft, tools) => ({ ...realModelDeps(), getModel: async () => (isObject(draft.dataModel) ? draft.dataModel : null), audit: tools.audit }),
};

async function gate(draft: Draft, deps: ToolDeps): Promise<Obj | null> {
    if (isBuilderTurn(draft) || (typeof draft.actorId === 'string' && draft.actorId && draft.actorId !== draft.userId)) return { ...ownerOnlyRefusal() };
    return gateOf(draft, deps);
}

/** The model table a call names, or the refusal the model reads. */
function tableOf(draft: Draft, args: unknown): Obj | { error: string; _fixHint: string } {
    const id = isObject(args) ? str(args.tableId) : '';
    const model = isObject(draft.dataModel) ? draft.dataModel : {};
    const t = (Array.isArray(model.tables) ? model.tables : []).find((x): x is Obj => isObject(x) && x.id === id && isModelTable(x));
    return t ?? { error: `"${id}" is no model table of this app.`, _fixHint: 'Pass tableId: the id of a model table (app_get_data_model lists them).' };
}

const names = (cols: Array<{ key: string; name: string | null }>): string => cols.map((c) => c.name ?? c.key).join('+');

/** A shape in a few words: "eq customer, range order_date; by product". */
function shapeWords(q: ShapeView | null): string {
    if (!q) return '';
    const parts = [
        q.filters.map((f) => `${f.op} ${f.col.name ?? f.col.key}`).join(', '),
        q.join.length ? `via ${names(q.join)}` : '',
        q.group.length ? `by ${names(q.group)}` : '',
        q.sort.length ? `sorted ${names(q.sort)}` : '',
    ].filter(Boolean);
    return `${q.kind}: ${parts.join('; ') || 'whole table'}`;
}

const summaryWords = (s: NonNullable<DecisionView['summary']>): string => `by ${[...(s.date ? [s.date.level] : []), ...s.by.map((c) => c.name ?? c.key)].join(' × ') || 'total'}`;

const decisionWords = (d: DecisionView | null): string | null => (d ? `${d.decision} (${d.reason})${d.index ? ` ${names(d.index.columns)}${d.index.where ? ` where ${d.index.where.col.key} ${d.index.where.op}` : ''}` : ''}` : null);

/** The view, compact (the tool's answer stays within its budget). */
function compact(v: SpeedView): Obj {
    return {
        rows: v.rows, targetMs: v.budget.targetMs, stopMs: v.budget.stopMs,
        questions: v.questions,
        indexes: v.indexes.map((ix) => `${names(ix.columns)} (${ix.reason}${ix.built === false ? ', next refresh' : ''})`),
        slow: v.slow.slice(0, 5).map((s) => ({ shape: s.shape, q: shapeWords(s.question), asked: s.asked, slow: s.slow, p50Ms: s.p50Ms, done: decisionWords(s.decision) })),
        proposals: v.proposals.slice(0, 5).map((d) => ({ shape: d.shape, ...(d.summary ? { summary: summaryWords(d.summary) } : { index: decisionWords(d) }) })),
        ...(v.summaries.length ? { summaries: v.summaries.map((x) => `${x.name}: ${summaryWords({ by: x.by, date: x.level ? { col: { key: '', name: null }, level: x.level } : null })}, ${x.rows ?? '?'} rows`) } : {}),
        leftAlone: v.leftAlone.slice(0, 5).map((d) => decisionWords(d)),
        dismissed: v.dismissed.slice(0, 5).map((d) => decisionWords(d)),
    };
}

/** Errors the speed code throws (HttpError) as the tool's refusal. */
async function attempt(work: () => Promise<Obj>): Promise<Obj> {
    try {
        return await work();
    } catch (e) {
        const err = e as { status?: number; code?: string; message?: string };
        if (typeof err.status !== 'number') throw e;
        return { error: String(err.message ?? 'The speed of this table could not be read.'), ...(err.code ? { code: err.code } : {}) };
    }
}

export async function speedTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, sd: SpeedToolDeps = speedToolDeps): Promise<Obj> {
    const refused = await gate(draft, deps);
    if (refused) return refused;
    const t = tableOf(draft, args);
    if ('error' in t) return t;
    return attempt(async () => compact(await modelSpeedView(appOf(draft), String(t.id), sd.modelDeps(draft, deps), { store: sd.store() })));
}

const MAX_COLUMNS = 3;
const PROPOSE_HINT = 'columns lists 1 to 3 column keys of the table, the most selective first; emptyOnly { column, empty } makes the index hold only the rows where that column is empty (or not).';

/** The proposal's index from the call, or the refusal. */
function indexOf(t: Obj, a: Obj): { columns: string[]; where?: { col: string; op: 'null' | 'notnull' } } | { error: string; _fixHint: string } {
    const keys = new Set((Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => str(f.key)).filter(Boolean));
    const columns = Array.isArray(a.columns) ? [...new Set(a.columns.map(str))].filter(Boolean) : [];
    if (!columns.length || columns.length > MAX_COLUMNS) return { error: 'An index holds 1 to 3 columns.', _fixHint: PROPOSE_HINT };
    const unknown = columns.find((c) => !keys.has(c));
    if (unknown) return { error: `"${unknown}" is no column of this table.`, _fixHint: PROPOSE_HINT };
    const e = isObject(a.emptyOnly) ? a.emptyOnly : null;
    if (!e) return { columns };
    if (!keys.has(str(e.column))) return { error: `"${str(e.column)}" is no column of this table.`, _fixHint: PROPOSE_HINT };
    return { columns, where: { col: str(e.column), op: e.empty === false ? 'notnull' : 'null' } };
}

const SUMMARY_HINT = `summary is { by: [0 to ${MAX_SUMMARY_BY} column keys], date?: { column: <a date column>, level: ${SUMMARY_LEVELS.join(' | ')} } }.`;

/** The summary of the call, or the refusal. */
function summaryOfArgs(t: Obj, a: Obj): SummaryDef | { error: string; _fixHint: string } {
    const fields = Array.isArray(t.fields) ? t.fields.filter(isObject) : [];
    const typeOf = (k: string): string | null => { const f = fields.find((x) => x.key === k); return f ? str(f.type) : null; };
    const s = isObject(a.summary) ? a.summary : {};
    const by = Array.isArray(s.by) ? [...new Set(s.by.map(str))].filter(Boolean) : [];
    const date = isObject(s.date) ? { field: str(s.date.column), level: str(s.date.level) } : null;
    if (by.length > MAX_SUMMARY_BY) return { error: `A summary splits by at most ${MAX_SUMMARY_BY} columns.`, _fixHint: SUMMARY_HINT };
    const unknown = by.find((c) => typeOf(c) === null);
    if (unknown) return { error: `"${unknown}" is no column of this table.`, _fixHint: SUMMARY_HINT };
    const linked = by.find((c) => !SUMMARY_SPLIT_TYPES.has(String(typeOf(c))));
    if (linked) return { error: `"${linked}" is a link, a file or a list: a summary splits by plain values only.`, _fixHint: SUMMARY_HINT };
    if (date && (!['date', 'datetime'].includes(String(typeOf(date.field))) || !SUMMARY_LEVELS.includes(date.level) || by.includes(date.field))) return { error: 'The date of a summary is a date column of the table, with a level.', _fixHint: SUMMARY_HINT };
    if (!by.length && !date) return { error: 'A summary needs a column to split on or a date.', _fixHint: SUMMARY_HINT };
    return { by, date };
}

/** A summary table as a proposal, with its estimated rows (the database's statistics, no row read). */
async function proposeSummary(draft: Draft, t: Obj, args: Obj, deps: ToolDeps, sd: SpeedToolDeps): Promise<Obj> {
    const def = summaryOfArgs(t, args);
    if ('error' in def) return def;
    const app = appOf(draft);
    const md = sd.modelDeps(draft, deps);
    const counts = await md.rowCounts(app).catch(() => ({} as Record<string, number>));
    const rows = Object.hasOwn(counts, str(t.key)) ? counts[str(t.key)] : null;
    const stats = await columnStatsWith((sql, params) => md.read(app, sql, params), str(t.key), rows);
    const estRows = rows === null ? null : estimateRows(def, stats, rows);
    const shapeHash = `ai_sm_${createHash('sha256').update(JSON.stringify([[...def.by].sort(), def.date])).digest('hex').slice(0, 20)}`;
    const store = sd.store();
    const was = (await store.decisionsOf(app.id, String(t.id))).find((d) => d.shapeHash === shapeHash);
    if (was && was.decision === 'dismissed') return { error: 'The person turned this summary down before.', _fixHint: 'Do not propose it again; tell the user it was dismissed earlier.' };
    if (was && was.decision === 'pinned') return { error: 'This summary was made already.', _fixHint: 'It answers the measures of this table now; app_speed lists it.' };
    const why = typeof args.why === 'string' ? { why: args.why.slice(0, 200) } : {};
    await store.putDecision({
        appId: app.id, orgId: app.organizationId ?? null, tableId: String(t.id), shapeHash, decision: 'proposed', reason: 'assistant',
        detail: { ...why, summary: def, ...(rows !== null ? { rows } : {}), ...(estRows !== null ? { estRows } : {}) }, index: null, decidedBy: 'assistant', p50Before: null,
    });
    return { proposal: shapeHash, summary: def, ...(estRows !== null ? { estRows } : {}), note: 'Nothing was built. The proposal waits in the Speed panel of this table, where the user applies or dismisses it. Tell the user so in one sentence.' };
}

export async function proposeSpeedTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, sd: SpeedToolDeps = speedToolDeps): Promise<Obj> {
    const refused = await gate(draft, deps);
    if (refused) return refused;
    const t = tableOf(draft, args);
    if ('error' in t) return t;
    if (isObject(args) && isObject(args.summary)) return proposeSummary(draft, t, args, deps, sd);
    return proposeIndex(draft, t, isObject(args) ? args : {}, sd);
}

/** An index as a proposal. */
async function proposeIndex(draft: Draft, t: Obj, args: Obj, sd: SpeedToolDeps): Promise<Obj> {
    const ix = indexOf(t, args);
    if ('error' in ix) return ix;
    const app = appOf(draft);
    const shapeHash = `ai_${createHash('sha256').update(JSON.stringify([ix.columns, ix.where ?? null])).digest('hex').slice(0, 20)}`;
    const store = sd.store();
    const was = (await store.decisionsOf(app.id, String(t.id))).find((d) => d.shapeHash === shapeHash);
    if (was && (was.decision === 'dismissed' || was.decision === 'removed')) return { error: 'The person turned this index down before.', _fixHint: 'Do not propose it again; tell the user it was dismissed earlier.' };
    await store.putDecision({
        appId: app.id, orgId: app.organizationId ?? null, tableId: String(t.id), shapeHash, decision: 'proposed', reason: 'assistant',
        detail: typeof args.why === 'string' ? { why: args.why.slice(0, 200) } : {}, index: ix, decidedBy: 'assistant', p50Before: null,
    });
    return { proposal: shapeHash, columns: ix.columns, ...(ix.where ? { where: ix.where } : {}), note: 'Nothing was built. The proposal waits in the Speed panel of this table, where the user applies or dismisses it. Tell the user so in one sentence.' };
}
