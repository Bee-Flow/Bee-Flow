/**
 * app_list_table_jobs over the Studio MCP (the older name of app_list_data_runs): the background jobs over the app's tables (the
 * derive runs that fill derived fields over the rows a table holds), newest first per table, so a
 * builder can follow a run it started with app_run_derive. Read-only.
 *
 * Per job: table, kind, status, when it started and ended, rows / done / changed / errors and the
 * stored error sentence (written for the owner, never a value of a row). Per table also whether
 * its derived values are marked as behind (a write that could not derive, waiting for the stale
 * pass). Same access as app_list_runs: the app's editors, with the same "not found" answer.
 */

import { createRequire } from 'node:module';
import { authorize } from './mcpRunLog.mts';
import { roleOfApp } from './mcpOwnerOnly.mts';
import type { RoleOf } from './mcpOwnerOnly.mts';
import { problemSentence } from './warehouse/runProblem.mts';
import type { TableJobStore } from '../stores/studioAppData/tableJobs.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string };

export type TableJobsDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canWrite: (app: App, userId: string) => boolean;
    /** How the caller builds the app: a builder hears the owner-only sentence (./mcpOwnerOnly.mts). */
    roleOf?: RoleOf;
    store: () => Pick<TableJobStore, 'recentJobs' | 'staleMarksOf'>;
    tableNames: (appId: string, ownerId: string) => Promise<Map<string, string>>;
    /** The app's data runs (warehouse load runs), newest first; absent: none. */
    dataRuns?: (appId: string, tableId: string | null) => Promise<Obj[]>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const KINDS = ['derive'];

async function namesOf(appId: string, ownerId: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    try {
        const meta = await nodeRequire('../stores/studioAppDataStore').getDataModel(appId, ownerId);
        const tables = isObject(meta?.model) && Array.isArray(meta.model.tables) ? meta.model.tables : [];
        for (const t of tables) {
            if (isObject(t) && typeof t.name === 'string') {
                if (typeof t.id === 'string') out.set(t.id, t.name);
                if (typeof t.key === 'string') out.set(t.key, t.name);
            }
        }
    } catch { /* names are a courtesy: the jobs answer without them */ }
    return out;
}

function defaultDeps(): TableJobsDeps {
    return {
        getApp: (appId) => nodeRequire('../stores/studioAppStore').getStudioApp(appId),
        canWrite: (app, userId) => nodeRequire('../stores/studioAppStore').canWriteStudioApp(app, userId),
        roleOf: roleOfApp,
        store: () => (nodeRequire('../stores/studioAppData/tableJobs.mts') as typeof import('../stores/studioAppData/tableJobs.mts')).tableJobStore(),
        tableNames: namesOf,
        dataRuns: async (appId, tableId) => {
            const runs = await (nodeRequire('../stores/studioAppData/dataJobQueue.mts') as typeof import('../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().listRuns(appId, { limit: 50 });
            return runs.filter((r) => !tableId || r.tableId === tableId) as unknown as Obj[];
        },
    };
}

function readArgs(a: Obj): { tableId: string | null; kind: string | null; perTable: number } | { error: string } {
    if (a.tableId !== undefined && !(typeof a.tableId === 'string' && ID_RE.test(a.tableId))) return { error: 'tableId is the id of a table of the app.' };
    if (a.kind !== undefined && !KINDS.includes(String(a.kind))) return { error: `kind is one of ${KINDS.join(', ')}.` };
    if (a.perTable !== undefined && !(Number.isInteger(a.perTable) && (a.perTable as number) >= 1 && (a.perTable as number) <= 20)) {
        return { error: 'perTable is a whole number from 1 to 20.' };
    }
    return { tableId: (a.tableId as string | undefined) ?? null, kind: (a.kind as string | undefined) ?? null, perTable: (a.perTable as number | undefined) ?? 3 };
}

const durationOf = (start: string | null, end: string | null): number | null => {
    if (!start) return null;
    const ms = (end ? Date.parse(end) : Date.now()) - Date.parse(start);
    return Number.isFinite(ms) ? Math.max(0, ms) : null;
};

/** The derive jobs of an app's tables, newest first per table, and the tables marked behind. */
export async function tableJobsOf(app: App, parsed: { tableId: string | null; kind: string | null; perTable: number }, deps: TableJobsDeps = defaultDeps()): Promise<Obj> {
    const store = deps.store();
    const [jobs, marks, names] = await Promise.all([
        store.recentJobs(app.id, parsed), store.staleMarksOf(app.id), deps.tableNames(app.id, app.userId),
    ]);
    const behind = marks.filter((m) => !parsed.tableId || m.tableId === parsed.tableId)
        .map((m) => ({ tableId: m.tableId, ...(names.has(m.tableId) ? { table: names.get(m.tableId) } : {}), reason: m.reason, markedAt: m.markedAt }));
    return {
        jobs: jobs.map((j) => ({
            tableId: j.tableId, ...(names.has(j.tableId) ? { table: names.get(j.tableId) } : {}), kind: j.kind, jobId: j.jobId,
            status: j.status, startedAt: j.startedAt, endedAt: j.endedAt, durationMs: durationOf(j.startedAt, j.endedAt),
            rows: j.rows, done: j.done, changed: j.changed, errors: j.errors, ...(j.error ? { error: j.error } : {}),
        })),
        ...(behind.length ? { behind } : {}),
        ...(jobs.length ? {} : { note: 'No table jobs yet. app_run_derive { tableId, dryRun: false } starts a derive run over the rows a table holds.' }),
    };
}

/**
 * app_list_table_jobs is the older name of app_list_data_runs (warehouse/sourceReadTools.mts): the
 * derive jobs as before, with the app's data runs (load runs of its sources) beside them.
 */
export async function listTableJobs(args: unknown, userId: string, deps: TableJobsDeps = defaultDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: 'app_list_table_jobs needs an appId.' };
    const app = await authorize(deps, appId, userId);
    if ('error' in app) return app;
    const parsed = readArgs(a);
    if ('error' in parsed) return parsed;
    const answer = await tableJobsOf(app, parsed, deps);
    const found = deps.dataRuns ? await deps.dataRuns(app.id, parsed.tableId).catch(() => []) : [];
    // Each run with what went wrong as the sentence the owner reads in the Sources tab, beside its code.
    const runs = found.map((r) => { const problem = problemSentence(r); return problem ? { ...r, problem } : r; });
    return { ...answer, ...(runs.length ? { runs } : {}), aliasOf: 'app_list_data_runs' };
}
