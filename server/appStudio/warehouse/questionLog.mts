/**
 * The question log: every measure query and every read of a model table that ran is counted under
 * its shape (questionShape.mts), with how long it took, whether a cached answer served it, whether it
 * missed the target of the question budget (questionBudget.mts) and whether it was stopped. No
 * value, no viewer and no row is kept: a shape names a table, its columns and the kind of each
 * condition.
 *
 *   recordQuestion({ appId, orgId, shape, ms, cached, stopped? })   never throws, never waits
 *   timedQuestion / timedRead                                        time a query and record it
 *
 * A question is never slowed down by its own record: recordQuestion adds it to a map in memory
 * (one entry per app and shape, so a screen that asks the same thing a thousand times is one
 * entry) and a timer writes the map in one batch (stores/studioAppData/questionLog.mts).
 *
 *   STUDIO_QUESTION_LOG_FLUSH_MS     5000   how long the map gathers before it is written
 *   STUDIO_QUESTION_LOG_BUFFER       1000   shapes the map holds between two writes; a new shape
 *                                           past it is not counted (0 = no limit)
 *   STUDIO_QUESTION_LOG_MAX_SHAPES   1000   shapes one app keeps in the log; a new shape past it is
 *                                           not kept (0 = no limit)
 *
 * Under NODE_ENV=test nothing is written unless a test sets the store (setQuestionLogStore).
 */

import { createRequire } from 'node:module';

import type { QuestionLogStore, ShapeEntry } from '../../stores/studioAppData/questionLog.mts';
import { QUESTION_DURATIONS_KEPT } from '../../stores/studioAppData/questionLogSchema.mts';
import { isQueryTimeout } from '../../core/dataEngine/queryTimeout.mts';
import { isOverTarget } from './questionBudget.mts';
import { readShape, shapeHash, type QuestionShape } from './questionShape.mts';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort(where: string, err: unknown): void };

export type QuestionRecord = {
    appId: string; orgId?: string | null; shape: QuestionShape; ms: number; cached: boolean; stopped?: boolean;
    /** The summary table that answered in place of the shape's table (its id). */
    summary?: string;
    /** A summary could have answered but was behind its table: the table answered. */
    behind?: boolean;
};

const flushMs = (): number => envInt('STUDIO_QUESTION_LOG_FLUSH_MS', 5000, { min: 0 });
const bufferCap = (): number => {
    const n = envInt('STUDIO_QUESTION_LOG_BUFFER', 1000, { min: 0 });
    return n === 0 ? Infinity : n;
};
export const maxShapesPerApp = (): number => {
    const n = envInt('STUDIO_QUESTION_LOG_MAX_SHAPES', 1000, { min: 0 });
    return n === 0 ? Infinity : n;
};

const pending = new Map<string, ShapeEntry>();
let timer: ReturnType<typeof setTimeout> | null = null;
let store: QuestionLogStore | null | undefined;
let skipped = 0;

/** The store the log is written to; null: nothing is written. For tests. */
export function setQuestionLogStore(s: QuestionLogStore | null | undefined): void {
    store = s;
}

function storeOf(): QuestionLogStore | null {
    if (store !== undefined) return store;
    if (process.env.NODE_ENV === 'test') return null;
    return (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore();
}

/** Shapes left out since the start because the map was full (for a test and a log line). */
export const skippedQuestions = (): number => skipped;

/** One question added to its shape's counts: asked, which table answered, cached or timed. */
function countInto(e: ShapeEntry, rec: QuestionRecord): void {
    e.asked++;
    if (rec.summary) { e.fromSummary = (e.fromSummary ?? 0) + 1; e.summaryId = rec.summary; }
    if (rec.behind) e.behind = (e.behind ?? 0) + 1;
    if (rec.cached) { e.cached++; return; }
    if (rec.stopped) e.stopped++;
    if (rec.stopped || isOverTarget(rec.ms)) e.slow++;
    e.durations.push(Math.max(0, Math.round(rec.ms)));
    if (e.durations.length > QUESTION_DURATIONS_KEPT) e.durations.splice(0, e.durations.length - QUESTION_DURATIONS_KEPT);
}

/** Count one question that ran (see the header). */
export function recordQuestion(rec: QuestionRecord): void {
    try {
        if (!rec.appId || !rec.shape || !storeOf()) return;
        const hash = shapeHash(rec.shape);
        const key = `${rec.appId}\u0000${hash}`;
        let e = pending.get(key);
        if (!e) {
            if (pending.size >= bufferCap()) { skipped++; return; }
            e = { appId: rec.appId, orgId: rec.orgId ?? null, shapeHash: hash, tableId: rec.shape.table, shape: rec.shape as unknown as Record<string, unknown>, asked: 0, cached: 0, slow: 0, stopped: 0, durations: [] };
            pending.set(key, e);
        }
        countInto(e, rec);
        schedule();
    } catch (err) {
        bestEffort('appStudio/warehouse/questionLog:record', err);
    }
}

function schedule(): void {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void flushQuestionLog(); }, flushMs());
    timer.unref?.();
}

/** Write what the map gathered (one batch); answers how many shapes were kept. */
export async function flushQuestionLog(): Promise<number> {
    if (timer) { clearTimeout(timer); timer = null; }
    const s = storeOf();
    if (!s || pending.size === 0) { pending.clear(); return 0; }
    const batch = [...pending.values()];
    pending.clear();
    try {
        return await s.addShapes(batch, { maxShapes: maxShapesPerApp() });
    } catch (err) {
        bestEffort('appStudio/warehouse/questionLog:flush', err);
        return 0;
    }
}

/** Time `fn` and count each shape it answers (`cached` from its answer); a stop or a failure is counted too. */
export async function timedQuestion<T>(at: { appId: string; orgId?: string | null; shapes: () => QuestionShape[] }, fn: () => Promise<T>, cachedOf: (answer: T) => boolean = () => false): Promise<T> {
    const start = performance.now();
    const note = (cached: boolean, stopped: boolean): void => {
        let shapes: QuestionShape[] = [];
        try { shapes = at.shapes(); } catch (err) { bestEffort('appStudio/warehouse/questionLog:shape', err); }
        const ms = performance.now() - start;
        for (const shape of shapes) recordQuestion({ appId: at.appId, orgId: at.orgId ?? null, shape, ms, cached, stopped });
    };
    try {
        const answer = await fn();
        note(cachedOf(answer), false);
        return answer;
    } catch (err) {
        if (isQueryTimeout(err)) note(false, true);
        throw err;
    }
}

/**
 * A read of a model table (dataReadRunner.js: a list or an aggregate) counted under its shape. Any other
 * table, and a model table that fetches its rows from a datatable (its `source`), is read as it is.
 */
export function timedRead<T>(app: { id: string; organizationId?: string | null }, table: unknown, kind: 'list' | 'aggregate', descriptor: unknown, fn: () => Promise<T>): Promise<T> {
    const t = table as Record<string, unknown> | null;
    if (!t || !isModelTable(t) || (t.source !== undefined && t.source !== null)) return fn();
    return timedQuestion({ appId: app.id, orgId: app.organizationId ?? null, shapes: () => { const s = readShape(t, kind, descriptor); return s ? [s] : []; } }, fn);
}
