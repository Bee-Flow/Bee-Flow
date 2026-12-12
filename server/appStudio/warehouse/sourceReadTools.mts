/**
 * The warehouse's builder tools that read (and the one that starts a load):
 *
 *   app_list_saved_connections  {}                         the owner's saved connections, by name only
 *   app_inspect_source          { sourceId }               the first page of a source: columns with
 *                               a profile, key and cursor candidates, the classification of personal
 *                               columns, and at most STUDIO_WH_AI_ROWS rows with every personal
 *                               column as a profile (inspectSource.mts, aiDataPayload.mts)
 *   app_run_data_job            { sourceId, mode: "trial" | "run", status? }
 *                               trial: the first page mapped as a load maps it, nothing written;
 *                               run: a real load (it waits for the user's confirmation in the chat
 *                               and is refused over MCP); status: the source's last runs
 *   app_list_data_runs          { sourceId?, tableId?, limit? } the run log: load runs, and the
 *                               derive jobs of the tables (app_list_table_jobs is its older name)
 *
 * Each asks the warehouse gate first (toolDeps.gateOf). An inspection or a trial the AI asks of a
 * source that signs in with the owner's saved connection waits until the owner confirmed that
 * source in the Sources tab (ownerConfirmation); the owner's own wizard reads at once.
 */

import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { aiDataPayload, aiRowCap, optInIdsOf, payloadNote } from './aiDataPayload.mts';
import { whereItReads } from './sourceOrigin.mts';
import { inspectForAi, inspectRead, inspectRows, personalOfRows } from './inspectSource.mts';
import { rawFieldsOf } from './rawRows.mts';
import { problemSentence } from './runProblem.mts';
import { appOf, gateOf, toolDeps, type Draft, type ToolDeps } from './toolDeps.mts';
import { trialRead } from './trialRun.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const connectorsOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.connectors) ? model.connectors.filter(isObject) : []);
const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);
const SOURCE_KINDS = ['rest', 'integration_tool', 'file', 'database'];

export async function listSavedConnections(draft: Draft, _args: unknown, deps: ToolDeps = toolDeps): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const list = await deps.connections(draft.userId);
    return {
        connections: list.map((c) => ({ provider: c.provider, status: c.status })),
        note: list.length
            ? 'A REST source names one of these in auth.credentialProvider; an integration source uses the connection of its integration. Only names: the credentials stay with the owner.'
            : 'The owner has no saved connections. They connect one in Settings → Connections; you never handle credentials.',
    };
}

/** A source of the draft's model by id: a connector that can load (rest, integration_tool, file). */
function sourceOf(draft: Draft, sourceId: unknown): Obj | { error: string; _fixHint: string } {
    const conns = connectorsOf(draft.dataModel).filter((c) => SOURCE_KINDS.includes(String(c.kind)));
    const c = conns.find((x) => x.id === sourceId);
    if (c) return c;
    return { error: `Unknown sourceId ${JSON.stringify(sourceId)}.`, _fixHint: `Sources that can load: ${conns.map((x) => x.id).join(', ') || '(none: add one with app_upsert_source)'}.` };
}

/** The raw table a source loads into, or null. */
function targetOf(draft: Draft, source: Obj): Obj | null {
    const load = isObject(source.load) ? source.load : null;
    return load ? tablesOf(draft.dataModel).find((t) => t.id === load.target && isRawTable(t)) ?? null : null;
}

const optInIds = (draft: Draft, source: Obj, target: Obj | null): string[] => (target ? optInIdsOf(draft.dataModel, target) : [String(source.id)]);

/** Who asks: the builder's AI (chat or MCP), or the owner in the wizard, who reads with their own click. */
export type Asker = 'ai' | 'owner';

/** A source that signs in somewhere with the owner's saved connection: a REST source with one, or an integration. */
const signsIn = (source: Obj): boolean =>
    (source.kind === 'rest' && isObject(source.auth) && typeof source.auth.credentialProvider === 'string') || source.kind === 'integration_tool';

/**
 * The AI reads a source that signs in with the owner's connection only after the owner confirmed
 * that source in the Sources tab, where its address and connection are named: until then the
 * read waits for them. A public address or a file of the app needs no confirmation to look at.
 */
async function ownerConfirmation(draft: Draft, source: Obj, deps: ToolDeps, asker: Asker): Promise<Obj | null> {
    if (asker === 'owner' || !signsIn(source)) return null;
    const app = appOf(draft);
    const confirmed = await deps.confirmedOwner(app.id, String(source.id)).catch(() => null);
    if (confirmed === app.userId) return null;
    return {
        error: `Source "${String(source.name || source.id)}" signs in with the owner's saved connection and is not confirmed yet. ${whereItReads(source.kind, source)}`,
        code: 'needs_owner_confirmation',
        _fixHint: 'Ask the owner to check and confirm the source in the Sources tab; then inspect or try it.',
    };
}

export async function inspectSourceTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, asker: Asker = 'ai'): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const a = isObject(args) ? args : {};
    const source = sourceOf(draft, a.sourceId);
    if ('error' in source) return source;
    const waits = await ownerConfirmation(draft, source, deps, asker);
    if (waits) return waits;
    const target = targetOf(draft, source);
    const app = appOf(draft);
    const insp = await inspectRead(deps.reader(source, app, isObject(source.load) ? source.load : {}), deps.scan, inspectRows());
    const ai = await inspectForAi(insp, { appId: app.id, ownerId: app.userId, orgId: app.organizationId ?? null, tool: 'app_inspect_source', target, optInIds: optInIds(draft, source, target), reader: asker }, deps.payload);
    return {
        sourceId: source.id, ...ai,
        note: `Column names are proposals only. Personal columns come as a profile (their kind and counts), never their values. Propose the raw table and its key with app_upsert_source { dryRun: true } first.${formatsNote(insp.columns)}`,
    };
}

/** What the builder must carry over for columns written another way: their format into load.formats, or every row is refused. */
function formatsNote(columns: ReadonlyArray<{ key: string; format?: unknown; formatAmbiguous?: boolean }>): string {
    const formatted = columns.filter((c) => c.format && !c.formatAmbiguous);
    const ambiguous = columns.filter((c) => c.formatAmbiguous);
    const parts: string[] = [];
    if (formatted.length) parts.push(` Columns ${formatted.map((c) => c.key).join(', ')} write their dates or numbers another way: give app_upsert_source load.formats ${JSON.stringify(Object.fromEntries(formatted.map((c) => [c.key, c.format])))}, or every row of them is refused.`);
    if (ambiguous.length) parts.push(` Columns ${ambiguous.map((c) => c.key).join(', ')} read day first as well as month first (or with either decimal sign): ask the user which, then give it in load.formats.`);
    return parts.join('');
}

async function trialAnswer(draft: Draft, source: Obj, target: Obj | null, deps: ToolDeps, asker: Asker): Promise<Obj> {
    const load = isObject(source.load) ? source.load : null;
    if (!load || !target) return { error: 'This source has no load block yet: give it a raw table and a key with app_upsert_source first.' };
    const app = appOf(draft);
    const trial = await trialRead(deps.reader(source, app, load), rawFieldsOf(target, load), load, inspectRows());
    const p = await aiDataPayload({
        tool: 'app_run_data_job', appId: app.id, ownerId: app.userId, orgId: app.organizationId ?? null,
        rows: trial.sample, personal: await personalOfRows(trial.sample, target, deps.scan, asker), maxRows: aiRowCap(), optInIds: optInIds(draft, source, target),
        // The organisation's Privacy Shield is about what reaches the AI: the owner's own test load is not shielded.
        shield: asker !== 'owner',
    }, deps.payload);
    const { sample: _sample, ...counts } = trial;
    const note = payloadNote(p);
    return {
        mode: 'trial', sourceId: source.id, trial: counts, rows: p.rows,
        ...(p.personalColumns ? { personalColumns: p.personalColumns } : {}),
        ...(note ? { _privacyNote: note } : {}),
        note: trial.missingKey.length
            ? `The source's rows have no field ${trial.missingKey.join(', ')}: a load with this key fails. Change load.key with app_upsert_source.`
            : 'Nothing was written. A real load runs with app_run_data_job { mode: "run" } once the owner confirmed the source in the Sources tab.',
    };
}

const describeRun = (r: Obj): Obj => ({
    jobId: r.jobId, kind: r.kind, sourceId: r.sourceId, tableId: r.tableId, status: r.status, trigger: r.trigger,
    rowsIn: r.rowsIn, inserted: r.inserted, updated: r.updated, deleted: r.deleted, rejected: r.rejected,
    ...(r.truncated ? { truncated: true } : {}), ...problemOf(r), ...(r.errorCode ? { errorCode: r.errorCode } : {}), ...(r.error ? { error: r.error } : {}),
    startedAt: r.startedAt, endedAt: r.endedAt, durationMs: r.durationMs,
});

/** What went wrong in a run as the sentence the owner reads in the Sources tab (runProblem.mts); relay it, not the code. */
function problemOf(r: Obj): Obj {
    const problem = problemSentence(r);
    return problem ? { problem } : {};
}

export async function runDataJobTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, asker: Asker = 'ai'): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const a = isObject(args) ? args : {};
    const source = sourceOf(draft, a.sourceId);
    if ('error' in source) return source;
    if (a.status === true) {
        const runs = await deps.listRuns(String(draft.appId), { sourceId: String(source.id), limit: 5 });
        return { sourceId: source.id, runs: runs.map((r) => describeRun(r as unknown as Obj)) };
    }
    if (a.mode === 'run') {
        const queued = await deps.runNow(appOf(draft), String(source.id), draft.userId);
        return { mode: 'run', sourceId: source.id, ...queued, note: 'The load runs in the background. Follow it with app_run_data_job { sourceId, status: true } or app_list_data_runs.' };
    }
    if (a.mode !== undefined && a.mode !== 'trial') return { error: 'mode is "trial" (read and map the first page, nothing written) or "run" (a real load).' };
    const waits = await ownerConfirmation(draft, source, deps, asker);
    if (waits) return waits;
    return trialAnswer(draft, source, targetOf(draft, source), deps, asker);
}

export async function listDataRunsTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps): Promise<Obj> {
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const a = isObject(args) ? args : {};
    const limit = Number.isInteger(a.limit) && (a.limit as number) >= 1 ? Math.min(50, a.limit as number) : 20;
    const sourceId = typeof a.sourceId === 'string' ? a.sourceId : null;
    const tableId = typeof a.tableId === 'string' ? a.tableId : null;
    const runs = (await deps.listRuns(String(draft.appId), { sourceId, limit })).filter((r) => !tableId || r.tableId === tableId);
    const derive = await deps.tableJobs(appOf(draft), { tableId });
    const sources = loadSources(draft.dataModel).map((c) => String(c.id));
    return {
        runs: runs.map((r) => describeRun(r as unknown as Obj)),
        ...derive,
        ...(runs.length ? {} : { runsNote: sources.length ? 'No load has run yet.' : 'This app has no sources yet.' }),
    };
}
