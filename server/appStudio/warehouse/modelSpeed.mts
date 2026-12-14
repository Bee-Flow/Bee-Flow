/**
 * The Speed panel of a model table: every index the refresh builds on it, with its columns, the
 * reason it exists (modelIndexes.mts) and, for an index a measure asked for, the measures that read
 * its column. Where the index is in the database already, its size. Then what the question log
 * (questionLog.mts) and the learning job (speedLearn.mts) know of the table: the budget, how many
 * questions it answered and how many missed the target, the slow questions with what was done about
 * them, the proposals that wait for a person, and what was left alone on purpose and why.
 *
 *   modelSpeedView(app, tableId)   { tableId, name, rows, budget, questions, indexes: [{ name, columns,
 *                                  unique, reason, measures, built, bytes, learned? }], slow, proposals, leftAlone, dismissed,
 *                                  summaries, summaryOf }
 *
 * STORED PER MONTH (monthParts.mts): `storage` says in how many month parts, or that the table stays
 * plain because its rows fall in more months than a table may have parts (monthCap.mts); the size of an
 * index is that of its parts' indexes.
 *
 * SUMMARY TABLES (core/dataEngine/measures/summaryTables.mts): the summaries of the table with their rows,
 * period and splits and how many questions they answered; a slow question names the summary that last
 * answered it, and how often a summary was behind; a summary proposal carries its estimated rows, refresh
 * cost and time. Opened on a summary itself, the view names the table it summarises.
 *
 * The owner's, like every model table read (routes/studioWarehouse.mts); no value of a row is read,
 * only the catalogue of the app's schema and the shapes of questions (no values). `built` is null
 * when the catalogue could not be read.
 */

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { isCalc, measuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { pathsRead } from '../../core/dataEngine/measures/measureAccess.mts';
import { assertWarehouse, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';
import { modelIndexes, type IndexReason } from './modelIndexes.mts';
import { cappedStorage } from './monthCap.mts';
import { monthFieldOf, monthlyTables } from './monthParts.mts';
import { questionBudget } from './questionBudget.mts';
import { learnedIndexName } from './speedLearn.mts';
import { summariesOf, summarySpecOf } from '../../core/dataEngine/measures/summaryTables.mts';
import { summaryDefOf } from './summaryDef.mts';
import type { DecisionRow, IndexDef, QuestionLogStore, ShapeRow } from '../../stores/studioAppData/questionLog.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

type Col = { key: string; name: string | null };

/** A question shape in the words the panel builds from: each column with its field's name. */
export type ShapeView = {
    kind: string; filters: Array<{ col: Col; op: string }>; group: Col[]; sort: Col[]; join: Col[];
};
/** What the product decided about a shape or an index. */
export type DecisionView = {
    shape: string; decision: DecisionRow['decision']; reason: string; detail: Record<string, unknown>;
    index: { columns: Col[]; where: { col: Col; op: string } | null } | null;
    decidedBy: DecisionRow['decidedBy']; p50Before: number | null; p50After: number | null; decidedAt: string | null;
    /** The question it was made for, when the log still holds it. */
    question: ShapeView | null; asked: number | null;
    /** A summary table it proposes or made: its splits and its date per period. */
    summary: { by: Col[]; date: { col: Col; level: string } | null } | null;
};

export type SpeedIndex = {
    name: string;
    /** Each column with the field's name; null for a column every table has (id, created_at). */
    columns: Col[];
    unique: boolean;
    reason: IndexReason | 'learned';
    /** The measures that read the column of a measure's index (its date field or link), by name. */
    measures: string[];
    built: boolean | null;
    bytes: number | null;
    /** A learned index: the decision behind it (the question, its times before and after). */
    learned?: DecisionView;
};
export type SlowQuestion = {
    shape: string; question: ShapeView; asked: number; slow: number; stopped: number; cached: number;
    p50Ms: number | null; p95Ms: number | null; lastSeen: string | null; decision: DecisionView | null;
    /** How often a summary answered it, the name of the last one, and how often a summary was behind. */
    fromSummary: number; answeredBy: string | null; behind: number;
};
/** A summary table of this table. */
export type SummaryView = { tableId: string; name: string; rows: number | null; level: string | null; by: Col[]; answered: number };
export type SpeedView = {
    tableId: string; name: string; rows: number | null; indexes: SpeedIndex[];
    budget: { targetMs: number; stopMs: number };
    /** Every question of the log on this table: asked, served from the cache, over the target. */
    questions: { asked: number; cached: number; slow: number };
    slow: SlowQuestion[]; proposals: DecisionView[]; leftAlone: DecisionView[]; dismissed: DecisionView[];
    summaries: SummaryView[];
    /** Opened on a summary: the table it summarises. */
    summaryOf: { tableId: string; name: string } | null;
    /** Stored per month (monthParts.mts): how many month parts; null when it is stored plain. */
    /** Stored per month in `parts` parts, or plain because its rows fall in more `months` than `maxParts` (monthCap.mts). */
    storage: { parts: number } | { months: number; maxParts: number } | null;
};

/** At most this many slow questions and left-alone lines are listed. */
const LISTED = 10;

/** The names of the measures of `t` that read `column` (as its date field, or along a path that starts there). */
function measuresReading(model: Obj, t: Obj, column: string, reason: IndexReason): string[] {
    if (reason !== 'measure_date' && reason !== 'link') return [];
    const out: string[] = [];
    for (const m of measuresOf(model)) {
        if (isCalc(m) || (m.table !== t.id && m.table !== t.key)) continue;
        const reads = reason === 'measure_date' ? [str(m.dateField)] : pathsRead(m);
        if (reads.some((p) => p === column || p.startsWith(`${column}.`))) out.push(str(m.name, str(m.key)));
    }
    return out;
}

/** The indexes the database holds on the live table, with their size; null when the catalogue could not be read. */
async function builtIndexes(app: ModelApp, tableKey: string, deps: ModelDeps): Promise<Map<string, number> | null> {
    const rows = await deps.read(
        app,
        // An index of a table stored per month has its size in its parts' indexes.
        "SELECT c.relname AS name, CASE WHEN c.relkind = 'I' THEN (SELECT coalesce(sum(pg_relation_size(p.relid)), 0) FROM pg_partition_tree(c.oid) AS p) ELSE pg_relation_size(c.oid) END AS bytes FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass(?)",
        [`"${tableKey.replace(/"/g, '""')}"`],
    ).catch(() => null);
    return rows ? new Map(rows.map((r) => [String(r.name), Number(r.bytes)])) : null;
}

export type SpeedDeps = { store: Pick<QuestionLogStore, 'shapesOf' | 'decisionsOf'> };

export function realSpeedDeps(): SpeedDeps {
    return { store: (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore() };
}

type Namer = (key: string) => Col;

function shapeView(shape: Record<string, unknown>, col: Namer): ShapeView {
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const filters = Array.isArray(shape.filters) ? shape.filters.filter(isObject) : [];
    return {
        kind: str(shape.kind), filters: filters.map((f) => ({ col: col(str(f.col)), op: str(f.op) })),
        group: list(shape.group).map(col), sort: list(shape.sort).map(col), join: list(shape.join).map(col),
    };
}

function indexView(ix: IndexDef | null, col: Namer): DecisionView['index'] {
    if (!ix) return null;
    return { columns: ix.columns.map(col), where: ix.where ? { col: col(ix.where.col), op: ix.where.op } : null };
}

function summaryView(detail: unknown, col: Namer): DecisionView['summary'] {
    const def = summaryDefOf(detail);
    return def ? { by: def.by.map(col), date: def.date ? { col: col(def.date.field), level: def.date.level } : null } : null;
}

function decisionView(d: DecisionRow, shapes: Map<string, ShapeRow>, col: Namer): DecisionView {
    const q = shapes.get(d.shapeHash);
    return {
        shape: d.shapeHash, decision: d.decision, reason: d.reason, detail: d.detail ?? {}, index: indexView(d.index, col),
        decidedBy: d.decidedBy, p50Before: d.p50Before, p50After: d.p50After, decidedAt: d.decidedAt,
        question: q ? shapeView(q.shape, col) : null, asked: q ? q.asked : null, summary: summaryView(d.detail, col),
    };
}

/** The log's part of the panel: the questions, the slow ones, the proposals and what was left alone. */
async function questionsPart(app: ModelApp, tableId: string, col: Namer, speed: SpeedDeps, tableName: (id: string) => string | null) {
    const [shapes, decisions] = await Promise.all([speed.store.shapesOf(app.id, tableId), speed.store.decisionsOf(app.id, tableId)]);
    const byHash = new Map(shapes.map((x) => [x.shapeHash, x]));
    const decided = new Map(decisions.map((d) => [d.shapeHash, d]));
    const view = (d: DecisionRow): DecisionView => decisionView(d, byHash, col);
    const slow: SlowQuestion[] = shapes.filter((x) => x.slow > 0).slice(0, LISTED).map((x) => ({
        shape: x.shapeHash, question: shapeView(x.shape, col), asked: x.asked, slow: x.slow, stopped: x.stopped, cached: x.cached,
        p50Ms: x.p50Ms, p95Ms: x.p95Ms, lastSeen: x.lastSeen, decision: decided.has(x.shapeHash) ? view(decided.get(x.shapeHash) as DecisionRow) : null,
        fromSummary: x.fromSummary ?? 0, answeredBy: x.summaryId ? tableName(x.summaryId) : null, behind: x.behind ?? 0,
    }));
    const answeredBy = new Map<string, number>();
    for (const x of shapes) if (x.summaryId) answeredBy.set(x.summaryId, (answeredBy.get(x.summaryId) ?? 0) + (x.fromSummary ?? 0));
    const of = (...kinds: string[]) => decisions.filter((d) => kinds.includes(d.decision));
    return {
        questions: shapes.reduce((a, x) => ({ asked: a.asked + x.asked, cached: a.cached + x.cached, slow: a.slow + x.slow }), { asked: 0, cached: 0, slow: 0 }),
        slow,
        proposals: of('proposed').map(view),
        leftAlone: of('left', 'removed').slice(0, LISTED).map(view),
        dismissed: of('dismissed').slice(0, LISTED).map(view),
        learned: of('learned').map(view),
        answeredBy,
    };
}

/** The summaries of a table (and, for a summary, the table it summarises), with their rows and what they answered. */
function summaryPart(model: Obj, t: Obj, counts: Record<string, number>, answered: Map<string, number>) {
    const rowsOf = (key: string): number | null => (Object.hasOwn(counts, key) ? counts[key] : null);
    const summaries: SummaryView[] = summariesOf(model, t.id).map((s) => {
        const nameOf = (k: string): string | null => {
            const f = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).find((x) => x.key === k);
            return f ? str(f.name, k) : null;
        };
        return {
            tableId: String(s.table.id), name: str(s.table.name, str(s.table.key)), rows: rowsOf(str(s.table.key)),
            level: s.date?.level ?? null, by: s.dims.map((k) => ({ key: k, name: nameOf(k) })), answered: answered.get(String(s.table.id)) ?? 0,
        };
    });
    const own = summarySpecOf(model, t);
    return { summaries, summaryOf: own ? { tableId: String(own.base.id), name: str(own.base.name, str(own.base.key)) } : null };
}

export async function modelSpeedView(app: ModelApp, tableId: string, deps: ModelDeps = realModelDeps(), speed: SpeedDeps = realSpeedDeps()): Promise<SpeedView> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : [];
    const t = tables.find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const tableKey = str(t.key);
    const [counts, built, monthly] = await Promise.all([deps.rowCounts(app), builtIndexes(app, tableKey, deps), monthlyTables((sql, params) => deps.read(app, sql, params))]);
    const fields = Array.isArray(t.fields) ? t.fields.filter(isObject) : [];
    const nameOf = (key: string): string | null => {
        const f = fields.find((x) => x.key === key);
        return f ? str(f.name, key) : null;
    };
    const col: Namer = (key) => ({ key, name: nameOf(key) });
    const tableName = (id: string): string | null => {
        const x = tables.find((y) => y.id === id);
        return x ? str(x.name, str(x.key)) : null;
    };
    const part = await questionsPart(app, tableId, col, speed, tableName);
    const learnedIndexes: SpeedIndex[] = part.learned.filter((d) => d.index).map((d) => {
        const decision = decisionsIndex(d);
        const name = learnedIndexName(tableId, decision);
        return { name, columns: decision.columns.map(col), unique: false, reason: 'learned', measures: [], built: built ? built.has(name) : null, bytes: built?.get(name) ?? null, learned: d };
    });
    const declared: SpeedIndex[] = modelIndexes(t).map((ix) => ({
        name: ix.name,
        columns: ix.columns.map(col),
        unique: ix.unique,
        reason: ix.reason,
        measures: ix.columns.length === 1 ? measuresReading(model, t, ix.columns[0], ix.reason) : [],
        built: built ? built.has(ix.name) : null,
        bytes: built?.get(ix.name) ?? null,
    }));
    return {
        tableId, name: str(t.name, tableKey),
        rows: Object.hasOwn(counts, tableKey) ? counts[tableKey] : null,
        indexes: [...declared.slice(0, -1), ...learnedIndexes, ...declared.slice(-1)],
        budget: questionBudget(),
        questions: part.questions, slow: part.slow, proposals: part.proposals, leftAlone: part.leftAlone, dismissed: part.dismissed,
        ...summaryPart(model, t, counts, part.answeredBy),
        storage: monthly.has(tableKey) ? { parts: monthly.get(tableKey) as number } : await cappedStorage((sql, params) => deps.read(app, sql, params), tableKey, monthFieldOf(t)),
    };
}

/** The index definition behind a learned decision, by its column keys. */
function decisionsIndex(d: DecisionView): IndexDef {
    const ix = d.index as NonNullable<DecisionView['index']>;
    return { columns: ix.columns.map((c) => c.key), ...(ix.where ? { where: { col: ix.where.col.key, op: ix.where.op as 'null' | 'notnull' } } : {}) };
}
