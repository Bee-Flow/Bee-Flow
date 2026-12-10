/**
 * app_run_derive: the AI builder and the Studio MCP run a table's derive rules (rules that fill
 * fields of a row from its other fields, appStudio/derive/) over the rows the table already holds.
 *
 *   { tableId }                      a dry run of the saved rules: counts and a few changed rows
 *   { tableId, rules: […] }          the same for rules that are not saved yet (checked like a save)
 *   { tableId, rules, destination }  unsaved rules for a details table ({ kind: 'details', table, link })
 *   { tableId, dryRun: false }       starts the run as a background job and answers at once
 *   { tableId, status: true }        the newest run of the table and how far it is
 *
 * A dry run is the default, so a call that names nothing else writes nothing. A real run takes
 * only the rules saved on the table (app_upsert_table { derive, deriveDetails }): what ran is then
 * what the table says, and every write fills new and changed rows the same way.
 *
 * OWNER ONLY, like the routes (routes/studioAppDerive.mts): a run rewrites the table, and a code
 * rule runs in the owner's sandbox budget. Refused at call time for anyone else.
 *
 * The answers carry row values (the sample of a dry run) to the model that asked, as
 * app_query_data does; a failure never does.
 */

import { createRequire } from 'node:module';
import { ruleSetsOf, type DeriveRule, type DeriveTable, type DetailsDestination } from '../derive/deriveShape.mts';
import type { DryRun } from '../derive/deriveBackfill.mts';
import type { TableJob } from '../../stores/studioAppData/tableJobs.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = { appId?: unknown; userId?: unknown; dataModel?: unknown };
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: DeriveTable[]; connectors?: unknown };
type Ctx = { app: App; model: Model; table: DeriveTable };

export type DeriveToolDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canWrite: (app: App, userId: string) => boolean;
    dryRun: (ctx: Ctx, opts: { sample?: number; rules?: DeriveRule[]; destination?: DetailsDestination | null }) => Promise<DryRun>;
    start: (ctx: Ctx) => Promise<{ jobId: string; status: 'running' }>;
    status: (ctx: Ctx) => Promise<TableJob | null>;
};

/** Changed rows a dry run shows when the call names no number, and the most it shows. */
export const TOOL_SAMPLE = 10;
export const TOOL_MAX_SAMPLE = 50;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export function defaultDeps(): DeriveToolDeps {
    const backfill = () => nodeRequire('../derive/deriveBackfill.mts') as typeof import('../derive/deriveBackfill.mts');
    return {
        getApp: (appId) => nodeRequire('../../stores/studioAppStore').getStudioApp(appId),
        canWrite: (app, userId) => nodeRequire('../../stores/studioAppStore').canWriteStudioApp(app, userId),
        dryRun: (ctx, opts) => backfill().dryRunBackfill(ctx, opts),
        start: (ctx) => backfill().startBackfill(ctx),
        status: (ctx) => backfill().backfillStatus(ctx),
    };
}

/** The owner's app, or the refusal. */
async function ownerApp(draftWrap: Draft, deps: DeriveToolDeps): Promise<{ app: App } | { refusal: Obj }> {
    const appId = typeof draftWrap.appId === 'string' ? draftWrap.appId : '';
    const userId = typeof draftWrap.userId === 'string' ? draftWrap.userId : '';
    if (!appId || !userId) return { refusal: { error: 'The app is not saved yet.', _fixHint: 'Create a table first (app_upsert_table saves the app), then call this tool again.' } };
    const app = await deps.getApp(appId).catch(() => null);
    if (!app || !deps.canWrite(app, userId)) return { refusal: { error: 'This app could not be read for you any more.', _fixHint: 'Reload the App Studio page; you may have lost edit access.' } };
    if (app.userId !== userId) {
        return { refusal: {
            error: 'app_run_derive rewrites the rows of a table with its derive rules, so only the owner can use it.',
            _fixHint: 'Ask the owner of the app to run the rules.',
        } };
    }
    return { app: { id: app.id, userId: app.userId, organizationId: app.organizationId || null } };
}

/** The table the call names, in the model the draft holds. */
function tableOf(draftWrap: Draft, args: Obj): { model: Model; table: DeriveTable } | { refusal: Obj } {
    const model: Model = isObject(draftWrap.dataModel) ? draftWrap.dataModel as Model : { tables: [] };
    const { tableIdHint } = nodeRequire('./dataToolsShared') as { tableIdHint: (m: unknown) => string };
    if (typeof args.tableId !== 'string' || !args.tableId) return { refusal: { error: 'tableId is required: the tbl_… id of the table whose rules run.', _fixHint: tableIdHint(model) } };
    const table = (model.tables || []).find((t) => t && t.id === args.tableId);
    if (!table) return { refusal: { error: `Unknown tableId ${JSON.stringify(args.tableId)}.`, _fixHint: tableIdHint(model) } };
    return { model, table };
}

const RULES_HINT = 'Read the rule shapes with app_inspect_catalog { extensions: ["tableOption.derive", "tableOption.deriveDetails"] }. A pattern is RE2: no look-around and no back-references.';
const DESTINATION_TEXT = 'destination is { kind: "fields" } (the default) or { kind: "details", table: <tbl_… id of the details table>, link: <fld_… id of its relation field to this table> }.';

/** The call's destination for unsaved rules: null for the fields of the table. */
function destinationOf(args: Obj): { destination: DetailsDestination | null } | { refusal: Obj } {
    const d = args.destination;
    if (d === undefined || d === null || (isObject(d) && d.kind === 'fields' && Object.keys(d).length === 1)) return { destination: null };
    if (isObject(d) && d.kind === 'details' && typeof d.table === 'string' && typeof d.link === 'string' && Object.keys(d).length === 3) {
        return { destination: { kind: 'details', table: d.table, link: d.link } };
    }
    return { refusal: { error: DESTINATION_TEXT, _fixHint: 'A details table has a unique single relation field to this table with onDelete "cascade"; app_get_data_model shows the ids.' } };
}

/** The unsaved rules of the call, checked like a save; `rules: undefined` when the call gives none. */
function givenRules(ctx: Pick<Ctx, 'model' | 'table'>, args: Obj): { rules?: DeriveRule[]; destination?: DetailsDestination | null } | { refusal: Obj } {
    if (args.rules === undefined || args.rules === null) return {};
    if (!Array.isArray(args.rules) || !args.rules.length) return { refusal: { error: 'rules is a non-empty list of derive rules; leave it out to run the rules saved on the table.', _fixHint: RULES_HINT } };
    const where = destinationOf(args);
    if ('refusal' in where) return where;
    const { rulesErrors } = nodeRequire('../derive/deriveTry.mts') as typeof import('../derive/deriveTry.mts');
    const errors = rulesErrors(ctx, args.rules, where.destination);
    if (errors.length) return { refusal: { error: 'These rules cannot run.', errors: errors.slice(0, 50), _fixHint: RULES_HINT } };
    return { rules: args.rules as DeriveRule[], destination: where.destination };
}

function sampleOf(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return TOOL_SAMPLE;
    return Math.min(TOOL_MAX_SAMPLE, Math.max(0, Math.floor(value)));
}

/** A failure worded for the model: the sentence of an error written for a client, else a neutral one. */
function failure(err: unknown): Obj {
    const e = err as { expose?: unknown; message?: unknown; code?: unknown } | null;
    if (!e || e.expose !== true || typeof e.message !== 'string') {
        return { error: 'The rules could not run over this table.', _fixHint: 'Try again in a moment; if it keeps failing, try the rules one at a time with rules: [<one rule>].' };
    }
    const code = typeof e.code === 'string' ? e.code : undefined;
    return {
        error: e.message,
        ...(code ? { code } : {}),
        _fixHint: code === 'derive_busy' ? 'Read how far that run is with app_run_derive { tableId, status: true }.' : RULES_HINT,
    };
}

function dryRunNote(result: DryRun, unsaved: boolean): string {
    const cut = result.total > result.rows ? ` The dry run looked at the first ${result.rows} of ${result.total} rows.` : '';
    const errors = result.errors ? ' errors counts the times a rule could not give its field a value that fits (the field stays empty there).' : '';
    const next = unsaved
        ? ' These rules are not saved: save them with app_upsert_table { tableId, fields, derive: […] } (for a details table deriveDetails: [{ id, destination, rules }]), then run them with dryRun: false.'
        : ' To fill the rows, call again with dryRun: false.';
    const details = result.detailsWouldChange ? ' detailsWouldChange is the number of rows of details tables a run would make or change.' : '';
    return `Nothing was written. wouldChange is the number of rows a run would change; sample shows some of them, before and after.${details}${cut}${errors}${next}`;
}

async function readStatus(ctx: Ctx, deps: DeriveToolDeps): Promise<Obj> {
    const job = await deps.status(ctx);
    if (!job) return { ok: true, job: null, note: 'No run yet for this table.' };
    return { ok: true, job };
}

async function runOrTry(ctx: Ctx, args: Obj, deps: DeriveToolDeps): Promise<Obj> {
    const given = givenRules(ctx, args);
    if ('refusal' in given) return given.refusal;
    const saved = ruleSetsOf(ctx.table).length > 0;
    if (args.dryRun === false && given.rules) {
        return { error: 'A real run uses the rules saved on the table, so rules cannot go with dryRun: false.', _fixHint: 'Save them first with app_upsert_table { tableId, fields, derive: […] }, then call app_run_derive { tableId, dryRun: false }.' };
    }
    if (!given.rules && !saved) {
        return { error: `Table ${JSON.stringify(ctx.table.key)} has no derive rules.`, _fixHint: 'Save rules with app_upsert_table { tableId, fields, derive: […] }, or try some here first with rules: […].' };
    }
    if (args.dryRun === false) {
        const job = await deps.start(ctx);
        return { ok: true, jobId: job.jobId, status: job.status, note: 'The run goes on in the background, 1000 rows at a time. Read how far it is with app_run_derive { tableId, status: true }.' };
    }
    const result = await deps.dryRun(ctx, { sample: sampleOf(args.sample), ...(given.rules ? { rules: given.rules, ...(given.destination ? { destination: given.destination } : {}) } : {}) });
    return { ok: true, ...result, note: dryRunNote(result, Boolean(given.rules)) };
}

export async function applyRunDerive(draftWrap: Draft, args: Obj, deps: DeriveToolDeps = defaultDeps()): Promise<Obj> {
    const call = isObject(args) ? args : {};
    const draft = isObject(draftWrap) ? draftWrap as Draft : {};
    const owner = await ownerApp(draft, deps);
    if ('refusal' in owner) return owner.refusal;
    const found = tableOf(draft, call);
    if ('refusal' in found) return found.refusal;
    const ctx: Ctx = { app: owner.app, model: found.model, table: found.table };
    try {
        return call.status === true ? await readStatus(ctx, deps) : await runOrTry(ctx, call, deps);
    } catch (e) {
        return failure(e);
    }
}
