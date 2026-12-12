/**
 * stores/studioAppData/questionLog.mts: the question log and the speed decisions of App Studio apps
 * (studio_app_question_shapes, studio_app_speed_decisions; DDL in ./questionLogSchema.mts).
 * appStudio/warehouse/questionLog.mts gathers what the measure and query compilers ran and writes it
 * here in batches; appStudio/warehouse/speedLearn.mts reads the slow shapes and records a decision
 * per shape; the Speed panel reads both (appStudio/warehouse/modelSpeed.mts).
 *
 *   addShapes(entries, { maxShapes })   one upsert per entry: the counts add up, the durations are
 *                                       appended and the oldest dropped past QUESTION_DURATIONS_KEPT.
 *                                       A new shape of an app that already keeps `maxShapes` is not
 *                                       kept (Infinity: no cap)
 *   shapesOf(appId, tableId?)           the shapes with their typical (p50) and slow (p95) time
 *   slowShapes(minSlow, limit)          shapes over the target at least `minSlow` times, every app
 *   resetDurations(appId, hash)         a shape's durations start again (after its index was built)
 *   pruneBefore(cutoff)                 shapes not asked since `cutoff` go, and the "left alone"
 *                                       decisions about them
 *   decisionsOf / putDecision / dropDecision   the decisions of an app (of one table)
 */

import type { Queryable } from './actionRuns.mts';
import { QUESTION_DURATIONS_KEPT, QUESTION_LOG_DDL } from './questionLogSchema.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export { QUESTION_LOG_DDL } from './questionLogSchema.mts';

type Row = Record<string, unknown>;

export type ShapeEntry = {
    appId: string; orgId: string | null; shapeHash: string; tableId: string; shape: Record<string, unknown>;
    asked: number; cached: number; slow: number; stopped: number; durations: number[];
    /** Answered from a summary table (the last one's id), and asked while a summary was behind its table. */
    fromSummary?: number; summaryId?: string | null; behind?: number;
};
export type ShapeRow = Omit<ShapeEntry, 'durations' | 'fromSummary' | 'summaryId' | 'behind'> & {
    p50Ms: number | null; p95Ms: number | null; timed: number; firstSeen: string | null; lastSeen: string | null;
    fromSummary: number; summaryId: string | null; behind: number;
};

export type Decision = 'learned' | 'proposed' | 'left' | 'removed' | 'dismissed' | 'pinned';
export type IndexDef = { columns: string[]; where?: { col: string; op: 'null' | 'notnull' } };
export type DecisionRow = {
    appId: string; orgId: string | null; tableId: string; shapeHash: string;
    decision: Decision; reason: string; detail: Record<string, unknown> | null; index: IndexDef | null;
    decidedBy: 'product' | 'assistant' | 'person';
    p50Before: number | null; p50After: number | null; builtAt: string | null; decidedAt: string | null;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));
const num = (v: unknown): number => Number(v) || 0;
const nullableNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
function json<T>(v: unknown): T | null {
    if (v && typeof v === 'object') return v as T;
    if (typeof v !== 'string') return null;
    try { return JSON.parse(v) as T; } catch { return null; }
}

/** The duration at fraction `q` of the sorted list (the nearest rank), or null for none. */
export function percentile(durations: readonly number[], q: number): number | null {
    if (!durations.length) return null;
    const s = [...durations].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}

function shapeRow(r: Row): ShapeRow {
    const durations = (Array.isArray(r.durations) ? r.durations : []).map(Number).filter(Number.isFinite);
    return {
        appId: String(r.app_id), orgId: (r.org_id as string | null) ?? null, shapeHash: String(r.shape_hash), tableId: String(r.table_id),
        shape: json<Record<string, unknown>>(r.shape) ?? {},
        asked: num(r.asked), cached: num(r.cached), slow: num(r.slow), stopped: num(r.stopped),
        p50Ms: percentile(durations, 0.5), p95Ms: percentile(durations, 0.95), timed: durations.length,
        firstSeen: iso(r.first_seen), lastSeen: iso(r.last_seen),
        fromSummary: num(r.from_summary), summaryId: (r.summary_id as string | null) ?? null, behind: num(r.behind),
    };
}

function decisionRow(r: Row): DecisionRow {
    return {
        appId: String(r.app_id), orgId: (r.org_id as string | null) ?? null, tableId: String(r.table_id), shapeHash: String(r.shape_hash),
        decision: String(r.decision) as Decision, reason: String(r.reason), detail: json<Record<string, unknown>>(r.detail),
        index: json<IndexDef>(r.index_def), decidedBy: String(r.decided_by) as DecisionRow['decidedBy'],
        p50Before: nullableNum(r.p50_before), p50After: nullableNum(r.p50_after), builtAt: iso(r.built_at), decidedAt: iso(r.decided_at),
    };
}

/** One batch entry: added up per app and shape, the newest durations kept; a new shape only under the cap. */
const ADD_SQL = `INSERT INTO studio_app_question_shapes AS s (app_id, org_id, shape_hash, table_id, shape, asked, cached, slow, stopped, durations, from_summary, behind, summary_id)
    SELECT $1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::integer[], $12, $13, $14
    WHERE $11::integer IS NULL
    OR EXISTS (SELECT 1 FROM studio_app_question_shapes WHERE app_id = $1 AND shape_hash = $3)
    OR (SELECT count(*) FROM studio_app_question_shapes WHERE app_id = $1) < $11::integer
    ON CONFLICT (app_id, shape_hash) DO UPDATE SET
    asked = s.asked + EXCLUDED.asked, cached = s.cached + EXCLUDED.cached,
    slow = s.slow + EXCLUDED.slow, stopped = s.stopped + EXCLUDED.stopped,
    from_summary = s.from_summary + EXCLUDED.from_summary, behind = s.behind + EXCLUDED.behind,
    summary_id = COALESCE(EXCLUDED.summary_id, s.summary_id),
    durations = (s.durations || EXCLUDED.durations)[GREATEST(1, cardinality(s.durations || EXCLUDED.durations) - ${QUESTION_DURATIONS_KEPT - 1}):],
    last_seen = NOW()
    RETURNING 1`;

const PUT_SQL = `INSERT INTO studio_app_speed_decisions (app_id, org_id, table_id, shape_hash, decision, reason, detail, index_def, decided_by, p50_before, p50_after, built_at, decided_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12, NOW())
    ON CONFLICT (app_id, table_id, shape_hash) DO UPDATE SET org_id = EXCLUDED.org_id, decision = EXCLUDED.decision,
    reason = EXCLUDED.reason, detail = EXCLUDED.detail, index_def = EXCLUDED.index_def, decided_by = EXCLUDED.decided_by,
    p50_before = EXCLUDED.p50_before, p50_after = EXCLUDED.p50_after, built_at = EXCLUDED.built_at, decided_at = NOW()`;

export function makeQuestionLogStore(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}) {
    /** Add a batch to the log; answers how many entries were kept. */
    async function addShapes(entries: readonly ShapeEntry[], { maxShapes = Infinity }: { maxShapes?: number } = {}): Promise<number> {
        await ready();
        const cap = Number.isFinite(maxShapes) ? Math.max(0, Math.floor(maxShapes)) : null;
        let kept = 0;
        for (const e of entries) {
            const durations = e.durations.slice(-QUESTION_DURATIONS_KEPT).map((d) => Math.max(0, Math.round(d)));
            const { rows } = await db.query(
                ADD_SQL,
                [e.appId, e.orgId, e.shapeHash, e.tableId, JSON.stringify(e.shape), e.asked, e.cached, e.slow, e.stopped, durations, cap,
                    e.fromSummary ?? 0, e.behind ?? 0, e.summaryId ?? null],
            );
            kept += rows.length;
        }
        return kept;
    }

    async function shapesOf(appId: string, tableId?: string): Promise<ShapeRow[]> {
        await ready();
        const { rows } = await db.query(
            'SELECT * FROM studio_app_question_shapes WHERE app_id = $1 AND ($2::text IS NULL OR table_id = $2) ORDER BY slow DESC, asked DESC, shape_hash',
            [appId, tableId ?? null],
        );
        return rows.map(shapeRow);
    }

    async function slowShapes(minSlow: number, limit: number): Promise<ShapeRow[]> {
        await ready();
        const { rows } = await db.query(
            'SELECT * FROM studio_app_question_shapes WHERE slow >= $1 ORDER BY app_id, table_id, slow DESC LIMIT $2',
            [Math.max(1, Math.floor(minSlow)), Math.max(1, Math.floor(limit))],
        );
        return rows.map(shapeRow);
    }

    async function resetDurations(appId: string, shapeHash: string): Promise<void> {
        await ready();
        await db.query("UPDATE studio_app_question_shapes SET durations = '{}', slow = 0, stopped = 0 WHERE app_id = $1 AND shape_hash = $2", [appId, shapeHash]);
    }

    /** Shapes not asked since `cutoff` go, with what was left alone about them; answers how many shapes went. */
    // stepwise: the second delete only tidies what the first left without a shape; a crash between them leaves it for the next prune
    async function pruneBefore(cutoff: Date): Promise<number> {
        await ready();
        const { rows } = await db.query('DELETE FROM studio_app_question_shapes WHERE last_seen < $1 RETURNING app_id', [cutoff]);
        await db.query(
            `DELETE FROM studio_app_speed_decisions d WHERE d.decision = 'left'
               AND NOT EXISTS (SELECT 1 FROM studio_app_question_shapes s WHERE s.app_id = d.app_id AND s.shape_hash = d.shape_hash)`,
        );
        return rows.length;
    }

    async function decisionsOf(appId: string, tableId?: string): Promise<DecisionRow[]> {
        await ready();
        const { rows } = await db.query(
            'SELECT * FROM studio_app_speed_decisions WHERE app_id = $1 AND ($2::text IS NULL OR table_id = $2) ORDER BY decided_at, shape_hash',
            [appId, tableId ?? null],
        );
        return rows.map(decisionRow);
    }

    /** Record a decision (one per app, table and shape: a newer one replaces it). */
    async function putDecision(d: Omit<DecisionRow, 'decidedAt' | 'builtAt' | 'p50After'> & { builtAt?: string | null; p50After?: number | null }): Promise<void> {
        await ready();
        await db.query(
            PUT_SQL,
            [d.appId, d.orgId, d.tableId, d.shapeHash, d.decision, d.reason, d.detail ? JSON.stringify(d.detail) : null,
                d.index ? JSON.stringify(d.index) : null, d.decidedBy, d.p50Before, d.p50After ?? null, d.builtAt ?? null],
        );
    }

    /** The decisions of one kind across apps (the learning job checks every learned index). */
    async function decisionsByKind(decision: Decision, limit: number): Promise<DecisionRow[]> {
        await ready();
        const { rows } = await db.query(
            'SELECT * FROM studio_app_speed_decisions WHERE decision = $1 ORDER BY app_id, table_id, shape_hash LIMIT $2',
            [decision, Math.max(1, Math.floor(limit))],
        );
        return rows.map(decisionRow);
    }

    async function dropDecision(appId: string, tableId: string, shapeHash: string): Promise<void> {
        await ready();
        await db.query('DELETE FROM studio_app_speed_decisions WHERE app_id = $1 AND table_id = $2 AND shape_hash = $3', [appId, tableId, shapeHash]);
    }

    return { addShapes, shapesOf, slowShapes, resetDurations, pruneBefore, decisionsOf, decisionsByKind, putDecision, dropDecision };
}

export type QuestionLogStore = ReturnType<typeof makeQuestionLogStore>;

type RealDb = { run: (sql: string, params?: unknown[]) => Promise<{ rows: Row[]; rowCount?: number | null }>; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../../db') as RealDb;

/** The schema init (ledgered, memoised): storeModules.js starts it at boot, after the data store's tables. */
export const initDB: () => Promise<void> = (nodeRequire('../lib/storeInit.js') as StoreInit).makeStoreInit('StudioAppQuestionLog', async () => {
    await (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB();
    const db = realDb();
    for (const sql of QUESTION_LOG_DDL) await db.exec(sql);
});

let singleton: QuestionLogStore | null = null;

/** The store over the core database. */
export function questionLogStore(): QuestionLogStore {
    if (!singleton) singleton = makeQuestionLogStore({ query: (sql, params) => realDb().run(sql, params) }, { ready: initDB });
    return singleton;
}
