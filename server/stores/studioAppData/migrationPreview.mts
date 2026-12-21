/**
 * What a data model change does to the rows an app already holds: the dry run
 * (previewDataModelChange) and the report a save returns (buildMigrationReport).
 *
 * A change can rebuild a stored computed field (a new expression, a new stored
 * field on a populated table: every row is recomputed by the database inside
 * the migration transaction) or convert a field's type in place
 * (core/dataEngine/dataModel/fieldConversion.mts). The dry run counts, against
 * the CURRENT schema and without writing anything, how many rows each op
 * touches and how many values cannot convert, with up to five examples per
 * conversion (cut to 60 characters). The examples are row values: they go to the
 * app's owner in the answer and are never logged.
 *
 * A failing migration statement is mapped to a fixed reason (migrationFailureFor);
 * the database's own message is never passed on.
 */

import { migrationPolicy } from '../lib/businessRules/lifecycle.mts';
import { createRequire } from 'node:module';
import { FAILURE_REASONS, migrationFailureFor, migrationFailureReason, type MigrationFailure } from './migrationFailure.mts';
import { withChecks, type ConstraintEntry } from './migrationChecks.mts';

const nodeRequire = createRequire(import.meta.url);
const { deps } = nodeRequire('./cycleDeps.js') as { deps: { dataModel: DataModelDeps; studioAppDbStore: DbStoreDeps } };
type ConvField = Record<string, unknown> & { id: string; key: string };

interface DataModelDeps {
    validateDataModel: (model: unknown) => { errors: string[] };
    planMigration: (oldModel: unknown, newModel: unknown, opts?: Record<string, unknown>) => PlanResult;
    emptyDataModel: () => Record<string, unknown>;
    unconvertibleWhere: (conv: { from: string; to: string; safe: boolean }, col: string, newF: ConvField, dialect?: string) => string | null;
    /** core/dataEngine/storedComputedConvert.mts: the engine's `beforePlan` step for the model a schema holds. */
    convertBeforePlan?: (model: unknown) => (client: unknown) => Promise<unknown>;
    /** appStudio/warehouse/monthSave.mts: a table stored per month whose date the save retypes or removes goes back to plain first. */
    warehouseBeforePlan?: (previous: unknown, next: unknown) => (client: unknown) => Promise<unknown>;
}
interface DbStoreDeps {
    query: (ownerId: string, appId: string, sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

export type OpKind = 'recompute' | 'convert' | 'unsupported' | 'drop' | 'index' | 'check';

export interface PlanOp {
    kind: OpKind;
    reason: string;
    tableId: string;
    tableKey: string;
    oldTableKey: string;
    fieldId: string;
    fieldKey: string;
    oldFieldKey: string;
    from?: string;
    to?: string;
    action?: 'refuse' | 'clear';
    /** drop, convert: the stored computed fields that read the column in the model the app has. */
    dependents?: string[];
    /** recompute: the stored computed fields the expression reads. */
    reads?: string[];
    /** recompute, check: how this engine keeps the field's column. */
    storage?: 'stored' | 'virtual' | 'trigger';
    /** index: what is built. */
    index?: { name: string; kind: 'index' | 'fulltext'; fields: string[] };
    first: number;
    last: number;
}

export interface PlanProbe { sql: string; at: number; opIndex: number; refuse: boolean; tableKey?: string }
/** A trigger function a plan made on Postgres (core/dataEngine/dataModel/migrationTriggerSteps.mts). */
export interface PlannedTrigger {
    tableId: string;
    tableKey: string;
    name: string;
    /** The line of the function each stored computed field is assigned on. */
    lines: Array<{ fieldId: string; fieldKey: string; line: number }>;
    /** The plan index of the UPDATE that recomputes the table's rows, or -1. */
    backfillAt: number;
}
export interface PlanResult { statements: string[]; ops: PlanOp[]; probes: PlanProbe[]; triggers?: PlannedTrigger[] }
export interface ProbeCount { opIndex: number; refuse?: boolean; n: number; bad: number; samples?: string[] }

interface ReportEntry { tableId: string; table: string; fieldId: string; field: string }
export interface RecomputeEntry extends ReportEntry {
    reason: string;
    rows: number | null;
    /**
     * How this engine keeps the column: SQLite can only add a generated column to an existing
     * table as VIRTUAL; on Postgres it is a plain column the table's trigger assigns.
     */
    storage?: 'stored' | 'virtual' | 'trigger';
    note?: string;
}
export interface ConvertEntry extends ReportEntry {
    from: string; to: string; rows: number | null; unconvertible: number | null; samples?: string[]; action: 'refuse' | 'clear';
}
export interface UnsupportedEntry extends ReportEntry { from: string; to: string }
/** A declared index or the word-search index of a field that the change builds over the rows the table holds. */
export interface IndexEntry extends ReportEntry { name: string; kind: 'index' | 'fulltext'; fields: string[]; rows: number | null }
export interface MigrationReport {
    statements: number;
    summary: string;
    recomputed: RecomputeEntry[];
    converted: ConvertEntry[];
    unsupported: UnsupportedEntry[];
    indexed: IndexEntry[];
    /** The dry run only: rows that break a rule the change adds, and values a removal keeps (./migrationChecks.mts). Counts only. */
    constraints?: ConstraintEntry[];
}
export type { ConstraintEntry };

export const MAX_SAMPLES = 5;
export const MAX_SAMPLE_CHARS = 60;
/** What a stored computed field added to an existing table is on SQLite (the report's `note`). */
export const VIRTUAL_NOTE = 'computed on read on this engine';
/** The longest statement a full listing shows whole (a generated column can carry a 2000-character expression). */
export const MAX_LISTED_STATEMENT_CHARS = 400;

const oneLine = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim();

/**
 * Compact human summary of a migration plan (the builder tool's `migration` line):
 * the first eight statements, cut to 80 characters. `full` (a dry run, where the
 * list IS the answer) names every statement instead.
 */
export function summariseMigration(plan: unknown, { full = false }: { full?: boolean } = {}): string {
    if (!Array.isArray(plan) || !plan.length) return 'no schema change';
    if (full) {
        return plan.map((s) => {
            const line = oneLine(s);
            return line.length > MAX_LISTED_STATEMENT_CHARS ? `${line.slice(0, MAX_LISTED_STATEMENT_CHARS)}…` : line;
        }).join('; ');
    }
    const shown = plan.slice(0, 8).map((s) => oneLine(s).slice(0, 80));
    if (plan.length > 8) shown.push(`… +${plan.length - 8} more`);
    return shown.join('; ');
}

function entryOf(op: PlanOp): ReportEntry {
    return { tableId: op.tableId, table: op.tableKey, fieldId: op.fieldId, field: op.fieldKey };
}

function recomputeEntry(op: PlanOp, count: ProbeCount | undefined): RecomputeEntry {
    const entry: RecomputeEntry = { ...entryOf(op), reason: op.reason, rows: count ? count.n : null };
    if (op.storage) entry.storage = op.storage;
    if (op.storage === 'virtual') entry.note = VIRTUAL_NOTE;
    return entry;
}

function convertEntry(op: PlanOp, count: ProbeCount | undefined): ConvertEntry {
    const entry: ConvertEntry = {
        ...entryOf(op), from: String(op.from), to: String(op.to),
        rows: count ? count.n : null, unconvertible: count ? count.bad : null, action: op.action === 'clear' ? 'clear' : 'refuse',
    };
    if (count && Array.isArray(count.samples) && count.samples.length) entry.samples = count.samples;
    return entry;
}

/**
 * The report of a plan, with the probe counts (from the engine, or the dry run) laid on.
 * A dropped column is no entry of its own (`drop` ops exist so a failing DROP names its
 * field). `full`: the summary names every statement (the dry run).
 */
export function buildMigrationReport(plan: PlanResult, probed: ProbeCount[] = [], { full = false }: { full?: boolean } = {}): MigrationReport {
    const byOp = new Map<number, ProbeCount>();
    for (const p of Array.isArray(probed) ? probed : []) byOp.set(p.opIndex, p);
    const report: MigrationReport = { statements: plan.statements.length, summary: '', recomputed: [], converted: [], unsupported: [], indexed: [] };
    plan.ops.forEach((op, i) => {
        const count = byOp.get(i);
        if (op.kind === 'recompute') report.recomputed.push(recomputeEntry(op, count));
        else if (op.kind === 'convert') report.converted.push(convertEntry(op, count));
        else if (op.kind === 'unsupported') report.unsupported.push({ ...entryOf(op), from: String(op.from), to: String(op.to) });
        else if (op.kind === 'index' && op.index) report.indexed.push({ ...entryOf(op), ...op.index, rows: count ? count.n : null });
    });
    report.summary = summaryWithCounts(summariseMigration(plan.statements, { full }), report);
    return report;
}

function summaryWithCounts(base: string, r: MigrationReport): string {
    const bits: string[] = [];
    for (const e of r.recomputed) {
        const note = e.note ? ` (${e.note})` : '';
        if (e.rows !== null) bits.push(`${e.table}.${e.field}: ${e.rows} row(s) recomputed${note}`);
        else if (note) bits.push(`${e.table}.${e.field}:${note}`);
    }
    for (const e of r.indexed) {
        const what = e.kind === 'fulltext' ? 'word-search index' : 'index';
        const rows = e.rows !== null ? `, built over ${e.rows} row(s)` : '';
        bits.push(`${e.table}: ${what} on ${e.fields.join(', ')}${rows}`);
    }
    for (const e of r.converted) {
        const bad = e.unconvertible ? `, ${e.unconvertible} value(s) cannot convert${e.action === 'clear' ? ' (cleared)' : ''}` : '';
        if (e.rows !== null) bits.push(`${e.table}.${e.field} ${e.from}→${e.to}: ${e.rows} row(s)${bad}`);
    }
    for (const e of r.unsupported) bits.push(`${e.table}.${e.field} ${e.from}→${e.to}: model only, the column keeps its values`);
    return bits.length ? `${base} — ${bits.join('; ')}` : base;
}

/** The conversions a refusal names (every refusing conversion, counted). */
export function refusedConversions(plan: PlanResult, probed: ProbeCount[]): ConvertEntry[] {
    return buildMigrationReport(plan, probed).converted.filter((c) => c.action === 'refuse');
}

// ── Failure reasons (fixed ids and sentences; never the database's text) ──

export { FAILURE_REASONS, migrationFailureReason, migrationFailureFor };
export type { MigrationFailure };

// ── The dry run ─────────────────────────────────────────────────────

function q(name: string): string {
    return `"${String(name).replace(/"/g, '""')}"`;
}

function cut(v: unknown): string {
    const s = typeof v === 'string' ? v : String(v);
    return s.length > MAX_SAMPLE_CHARS ? `${s.slice(0, MAX_SAMPLE_CHARS)}…` : s;
}

/** The table of the new model an op changes, or undefined. */
function tableOfOp(op: PlanOp, newModel: unknown): { id?: string; layer?: unknown; fields?: Array<Record<string, unknown>> } | undefined {
    const tables = (newModel && typeof newModel === 'object' && Array.isArray((newModel as { tables?: unknown }).tables))
        ? (newModel as { tables: Array<{ id?: string; layer?: unknown; fields?: Array<Record<string, unknown>> }> }).tables : [];
    return tables.find((t) => t && t.id === op.tableId);
}

/** A table in a warehouse layer (`layer` set: core/dataEngine/dataModel/warehouseWords.mts isLayerTable). */
const inLayer = (t: { layer?: unknown } | undefined): boolean => typeof t?.layer === 'string' && t.layer !== '';

/** The bad-value predicate of a conversion against the CURRENT column (old key). */
function oldColumnPredicate(op: PlanOp, newModel: unknown): string | null {
    const nf = (tableOfOp(op, newModel)?.fields || []).find((f) => f && f.id === op.fieldId);
    if (!nf || !op.from || !op.to) return null;
    return deps.dataModel.unconvertibleWhere({ from: op.from, to: op.to, safe: true }, op.oldFieldKey, nf as unknown as ConvField);
}

async function countOp(appId: string, ownerId: string, op: PlanOp, newModel: unknown): Promise<ProbeCount | null> {
    const db = deps.studioAppDbStore;
    const t = q(op.oldTableKey);
    const bad = op.kind === 'convert' ? oldColumnPredicate(op, newModel) : null;
    const badSql = bad ? `COALESCE(SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END), 0)` : '0';
    try {
        const { rows } = await db.query(ownerId, appId, `SELECT COUNT(*) AS n, ${badSql} AS bad FROM ${t}`);
        const out: ProbeCount = { opIndex: -1, n: Number(rows?.[0]?.n) || 0, bad: Number(rows?.[0]?.bad) || 0 };
        // A raw table's values are never quoted back (this preview reaches the AI builder too): its count only.
        if (bad && out.bad > 0 && !inLayer(tableOfOp(op, newModel))) {
            const s = await db.query(ownerId, appId, `SELECT DISTINCT ${q(op.oldFieldKey)} AS v FROM ${t} WHERE ${bad} LIMIT ${MAX_SAMPLES}`);
            out.samples = (s.rows || []).map((r) => cut(r.v));
        }
        return out;
    } catch {
        // A table or column the database does not have (drift): no count.
        return null;
    }
}

export interface PreviewResult {
    ok: boolean;
    dryRun?: true;
    invalid?: true;
    errors?: string[];
    currentVersion?: number;
    report?: MigrationReport;
}

/**
 * The dry run of a data model save against the app's current model (`current`,
 * from getDataModel; null = no model yet): what the save WOULD do to the rows,
 * with the type conversions on. Reads only (owner-scoped through the per-app
 * engine); writes nothing, bumps no version. stores/studioAppData/dataModel.js
 * previewDataModelChange reads `current` and calls this.
 */
export async function previewAgainst(
    appId: string, ownerId: string, model: unknown,
    current: { model?: unknown; modelVersion?: number } | null,
    { onUnconvertible = 'refuse' }: { onUnconvertible?: 'refuse' | 'clear' } = {},
): Promise<PreviewResult> {
    const dm = deps.dataModel;
    const { errors } = dm.validateDataModel(model);
    if (errors.length) return { ok: false, invalid: true, errors };
    const currentModel = current && current.model ? current.model : dm.emptyDataModel();
    const plan = dm.planMigration(currentModel, model, { convertTypes: true, onUnconvertible: onUnconvertible === 'clear' ? 'clear' : 'refuse' });
    const probed: ProbeCount[] = [];
    for (const [i, op] of plan.ops.entries()) {
        if (op.kind === 'unsupported' || op.kind === 'drop' || op.kind === 'check') continue;
        const c = await countOp(appId, ownerId, op, model);
        if (c) probed.push({ ...c, opIndex: i });
    }
    // NOT NULL, unique, check and drop against the rows as they are: counts only (migrationChecks.mts).
    // Only the Postgres engine keeps a removal's values in a restore point (appStudio/goLive/migrationGuard.mts).
    const { isPg } = nodeRequire('../../utils/engineFlag') as { isPg: () => boolean };
    const report = await withChecks(buildMigrationReport(plan, probed, { full: true }), currentModel, model, async (sql) => {
        const { rows } = await deps.studioAppDbStore.query(ownerId, appId, sql);
        return Number(rows?.[0]?.n) || 0;
    }, isPg());
    return { ok: true, dryRun: true, currentVersion: current?.modelVersion ?? 0, report };
}

// ── Running a planned migration (saveDataModelIn) ───────────────────

const log = nodeRequire('../../telemetry/log.js') as { warn: (msg: string) => void };

export interface MigrationIo {
    applyMigration: (ownerId: string, appId: string, plan: string[], opts: Record<string, unknown>) => Promise<{ probed?: ProbeCount[] } | null | undefined>;
    isPg: () => boolean;
}

export type SaveRefusal =
    | { ok: false; conversionRefused: true; conversions: ConvertEntry[] }
    | { ok: false; conversionUnsupported: true; conversions: UnsupportedEntry[] }
    | { ok: false; migrationFailed: true; failure: MigrationFailure };

function unsupportedChecks(planned: PlanResult, check: boolean) {
    return check ? buildMigrationReport(planned).unsupported : [];
}

export type PlannedOutcome = { ok: true; probed: ProbeCount[] } | { ok: false; probed: ProbeCount[]; result: SaveRefusal };

/**
 * What the Postgres engine takes besides the plan: the save's transaction, and what runs before the plan in it:
 * the conversion of the schema, then the tables stored per month that the save would break put back to plain.
 */
function pgOptions(client: unknown, current: unknown, next: unknown): Record<string, unknown> {
    if (current === undefined) return { client };
    const steps = [deps.dataModel.convertBeforePlan?.(current), next === undefined ? undefined : deps.dataModel.warehouseBeforePlan?.(current, next)]
        .filter((s): s is (c: unknown) => Promise<unknown> => typeof s === 'function');
    return { client, ...(steps.length ? { beforePlan: async (c: unknown) => { for (const step of steps) await step(c); } } : {}) };
}

/**
 * Run a planned migration on the per-app engine (`client`: the save's own
 * Postgres transaction). A refusing probe and a failing recompute/convert
 * statement come back as the save's result (the caller rolls back); every
 * other error is thrown. `refuseUnsupported` (a save that converts types):
 * a type change outside the safe pairs is refused before anything runs,
 * instead of leaving a model whose type no longer matches its column.
 *
 * `current` is the model the app holds. On Postgres the engine first brings a
 * schema whose stored computed fields are still generated columns to the form
 * the plan is written for, once per schema and from that model
 * (core/dataEngine/storedComputedConvert.mts convertUnlessMarked); `next`, the model being saved, lets a
 * table stored per month that the plan would break go back to plain first (appStudio/warehouse/monthSave.mts).
 */
export async function applyPlanned(
    io: MigrationIo,
    { ownerId, appId, client, planned, nextVersion, refuseUnsupported = false, current, next }:
        { ownerId: string; appId: string; client: unknown; planned: PlanResult; nextVersion: number; refuseUnsupported?: boolean; current?: unknown; next?: unknown },
): Promise<PlannedOutcome> {
    const unsupported = unsupportedChecks(planned, refuseUnsupported);
    if (unsupported.length) return { ok: false, probed: [], result: { ok: false, conversionUnsupported: true, conversions: unsupported } };
    try {
        const rulePolicy = migrationPolicy(current, next);
        const res = await io.applyMigration(ownerId, appId, planned.statements, {
            ...(rulePolicy ? { rulePolicy } : {}),
            targetVersion: nextVersion,
            ...(planned.probes.length ? { probes: planned.probes } : {}),
            ...(io.isPg() ? pgOptions(client, current, next) : {}),
        });
        return { ok: true, probed: res && Array.isArray(res.probed) ? res.probed : [] };
    } catch (e) {
        const err = (e && typeof e === 'object') ? e as { code?: unknown; probed?: ProbeCount[] } : {};
        if (err.code === 'migration_precondition') {
            return { ok: false, probed: [], result: { ok: false, conversionRefused: true, conversions: refusedConversions(planned, err.probed || []) } };
        }
        const failure = migrationFailureFor(e, planned);
        if (!failure) throw e;
        // Ids, keys and the SQLSTATE / SQLite code only: the message can quote row values.
        log.warn(`[StudioAppDataStore] migration ${failure.kind} failed for ${appId} ${failure.tableId}.${failure.fieldId} (${failure.reason}, ${failure.code || 'no code'})`);
        return { ok: false, probed: [], result: { ok: false, migrationFailed: true, failure } };
    }
}
