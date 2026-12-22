/**
 * App Studio action executor — the `transaction` step: record writes on the
 * app's own tables that land together or not at all.
 *
 * ONE server step. Optional file generators run first, as private pending
 * uploads. Every record child (create_record / update_record / delete_record)
 * is resolved and compiled up front, then all statements run in ONE database
 * batch (studioAppDbStore.batch, a single transaction on both engines). An
 * update or delete that changes no row (missing, outside the viewer's scope,
 * or changed by someone else when it carries expectedUpdatedAt) fails the
 * batch through `expectChanges`, so nothing an earlier child wrote is kept.
 *
 * A child's resultVar is readable by the children after it (`vars.order.id`):
 * an insert's id is chosen before the statement runs. The step's result is
 * `{ results, vars, count }`; the runners copy `vars` into the sequence's vars.
 *
 * Refused before record changes: a child of another kind, a missing table, a
 * table backed by a Studio datatable (another store: no shared rollback), a
 * role that may not write. Quotas are checked once, before the batch.
 *
 * A filter-mode update/delete child (package 5, PLAN decision 12) is ONE
 * set-based statement with a limited subquery, so it also sees rows an earlier
 * child created in the same batch; it carries no expectChanges (zero matches is
 * fine) and its result is `{ changed }`. A filter value that resolves to nothing
 * blocks that child: no statement, a note, the other children still commit.
 *
 * RECORD TRIGGERS. A transaction in a run that names the origin of its writes (`ctx.writeSource`,
 * triggers/recordTriggerRule.mts rule 1) records the change of every create / update / delete BY
 * ID on a table with an armed record trigger, in the order of the children, and only once the
 * batch committed (triggers/recordCapture.mts reads each row before and after its statement, in
 * the same batch). A filter-mode child records nothing: its rows are picked by the statement
 * itself inside the transaction, so they cannot be read by id before and after it. Without an
 * origin or an armed table the batch is the statements it always was.
 *
 * DERIVE RULES. The statements are compiled before any runs, so a child's derived values are
 * made after the commit (derive/deriveSync.mts rederiveRows): the rows a by-id create or update
 * wrote, when its values touch a field a rule reads. A filter-mode update cannot name its rows,
 * so it marks the table stale and the stale pass derives it. Best effort: the step already
 * committed, and what could not be derived is marked stale.
 */

import { createRequire } from 'node:module';
import { applyFieldRules } from '../../core/dataEngine/fieldRules.mts';
import { hasDeleteRules } from './cascadeDelete.mts';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { withRecordUploads } from '../recordUploads.mts';
import { checkSubmissionReferences, withTransactionFiles } from './transactionFiles.mts';
import { expandGroups, groupTemplate, MAX_GROUP_BYTES } from '../transactionGroups.mts';
import { submissionActor } from '../visitorIdentity.mts';
import { asWriter, reviewOf } from '../../stores/lib/businessRules/actor.mts';
import { execSegments } from './recordWriteExec.mts';
import type { Segment } from './recordWriteExec.mts';
import { bookkeeping, savedResult, segmentsOf, type App, type Obj, type Planned, type Records, type Statement, type Table } from './transactionResults.mts';

const nodeRequire = createRequire(import.meta.url);

const { TRANSACTION_CHILD_KINDS, MAX_TRANSACTION_STEPS } = nodeRequire('../../shared/appDefinition/stepFlow.mjs') as {
    TRANSACTION_CHILD_KINDS: readonly string[]; MAX_TRANSACTION_STEPS: number;
};

type Deps = {
    queryCompiler: {
        compileInsert(t: Table, v: Obj, o: Obj): { sql: string; params: unknown[]; id: string };
        compileUpdate(t: Table, id: string, v: Obj, f: unknown, o: Obj): { sql: string; params: unknown[] };
        compileDelete(t: Table, id: string, f: unknown): { sql: string; params: unknown[] };
    };
    rls: { assertCanWrite(t: Table, role: unknown, op: string): void; compileAccessFilter(t: Table, role: unknown, viewer: unknown, op: string): unknown };
    db: { batch(ownerId: string, appId: string, statements: Statement[]): Promise<unknown[]> };
    execSegments(db: Deps['db'], app: App, segments: Segment[], by: { source?: unknown; viewer?: unknown }): Promise<unknown[]>;
    quota: { assertRowQuota(app: App, key: string, adding?: number, appAdding?: number): Promise<void>; assertDbByteQuota(app: App): Promise<void> };
    isDatatableBacked(t: Table): boolean;
    shared: {
        findTable(model: unknown, id: unknown): Table | null;
        buildServerScope(ctx: Obj): unknown;
        resolveBinding(b: unknown, ctx: Obj, scope: unknown): unknown;
        resolveValues(v: unknown, ctx: Obj, scope: unknown): Obj;
        coerceRecordId(v: unknown): string | null;
        writeViewer(ctx: Obj): Obj;
    };
    records: Records;
    describeStepError(e: unknown, step: unknown): { ok: false; error: string; code: string; retryable: boolean };
    bulk: {
        compileDeleteMatching(t: Table, f: unknown[], a: unknown, o: Obj): { sql: string; params: unknown[] };
        compileUpdateMatching(t: Table, v: Obj, f: unknown[], a: unknown, o: Obj): { sql: string; params: unknown[] };
        clampBulkLimit(l: unknown): number;
    };
    derive(): DeriveSync;
};

type DeriveCtx = { app: App; model: unknown; table: Table };
type DeriveSync = {
    hasWriteDerive(t: Table): boolean;
    rederiveRows(ctx: DeriveCtx, writes: Array<{ id: string; values: Obj }>): Promise<void>;
    markTableStale(ctx: DeriveCtx): Promise<void>;
};

/**
 * The data-version and row-count bumps after a commit, best effort like the
 * record writes' own (actionExecutor/records.js): the rows are already saved,
 * a missed bump is a stale cache, never a failed step.
 */
function bookkeepingStore(): Deps['records'] {
    const store = nodeRequire('../../stores/studioAppDataStore') as {
        bumpDataVersion(appId: string, key: string, ownerId: string): Promise<unknown>;
        bumpRowCount(appId: string, key: string, delta: number, ownerId: string): Promise<unknown>;
    };
    const log = nodeRequire('../../telemetry/log') as { warn: (msg: string, meta?: Obj) => void };
    const quietly = async (what: string, run: () => Promise<unknown>): Promise<void> => {
        try { await run(); } catch (e) { log.warn(`[ActionExecutor] transaction ${what} bump failed`, { name: (e as Error)?.name ?? null }); }
    };
    return {
        bumpVersion: (app, key) => quietly('data-version', () => store.bumpDataVersion(app.id, key, app.userId)),
        bumpCount: (app, key, delta) => quietly('row-count', () => store.bumpRowCount(app.id, key, delta, app.userId)),
    };
}

function defaultDeps(): Deps {
    return {
        queryCompiler: nodeRequire('../queryCompiler'),
        rls: nodeRequire('../rlsGateway'),
        db: nodeRequire('../../stores/studioAppDbStore'),
        execSegments,
        quota: nodeRequire('../studioAppQuota'),
        isDatatableBacked: (nodeRequire('../datatableSource') as { isDatatableBacked: (t: Table) => boolean }).isDatatableBacked,
        shared: nodeRequire('./shared'),
        records: bookkeepingStore(),
        describeStepError: (nodeRequire('./stepErrors.mts') as { describeStepError: Deps['describeStepError'] }).describeStepError,
        bulk: nodeRequire('../../core/dataEngine/queryCompilerBulk.mts'),
        derive: deriveSync,
    };
}

/** derive/deriveSync.mts, by its feature name: the rules write rows through the record layer, so it never requires them. */
function deriveSync(): DeriveSync {
    return (nodeRequire('../../core/featureModules') as { featureModule: (n: string) => DeriveSync }).featureModule('appStudio/derive/deriveSync');
}

const refuse = (error: string, code: string): { ok: false; error: string; code: string; retryable: false } => ({ ok: false, error, code, retryable: false });
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Step N of the transaction (1-based, as a person counts) and its kind. */
const label = (i: number, kind: string): string => `Step ${i + 1} of the transaction (${kind})`;

type Refusal = ReturnType<typeof refuse>;

function submissionKey(d: Deps, step: Obj, ctx: Obj): string | Refusal | undefined {
    if (step.idempotencyKey === undefined) return;
    const raw = d.shared.resolveBinding(step.idempotencyKey, ctx, d.shared.buildServerScope(ctx));
    const key = typeof raw === 'string' ? raw.trim() : Number.isFinite(raw) ? String(raw) : '';
    if (!key || key.length > 200) return refuse('Give this submission a reference of 1–200 characters. Nothing was saved.', 'transaction_key_invalid');
    const viewer = d.shared.writeViewer(ctx);
    // Persist only a digest. A key belongs to a single app, actor and action.
    return hashDefinition([viewer.id ?? null, ctx.actionId ?? null, key]);
}

/** A blank filter on a legacy transaction may be a no-op. A keyed submission
 * must either record all its writes and its receipt or stop the sequence. */
function refusedSubmission(operation: string | undefined, plan: Planned[]) {
    if (!operation || (plan.length && plan.every(p => p.statement))) return;
    return refuse('A submission needs a write for every step. Check the filter values. Nothing was saved.', 'transaction_invalid');
}

/** The child's table, or why it cannot take part. */
function tableFor(d: Deps, model: unknown, child: Obj, i: number, kind: string): { table: Table } | Refusal {
    const table = d.shared.findTable(model, child.tableId);
    if (!table) return refuse(`${label(i, kind)}: Table not found. Nothing was saved.`, 'transaction_invalid');
    if (d.isDatatableBacked(table)) {
        return refuse(`${label(i, kind)}: a linked table cannot be written in a transaction (it lives in another store, so it cannot be rolled back together). Nothing was saved.`, 'transaction_linked_table');
    }
    // A delete that relation onDelete rules follow walks other tables (cascadeDelete.mts): one record at a time, outside a transaction.
    if (kind === 'delete_record' && hasDeleteRules(model, table)) {
        return refuse(`${label(i, kind)}: records of this table have linked records that follow a delete rule, so they are deleted one at a time outside a transaction. Nothing was saved.`, 'transaction_invalid');
    }
    return { table };
}

type Transaction = { d: Deps; app: App; model: unknown; step: Obj; operation?: string };
type WriteTarget = { table: Table; child: Obj; i: number; kind: string; ctx: Obj; scope: unknown; viewer: Obj; resultVar: string | null };

/** One child, compiled against the vars the children before it produced. */
function planChild({ d, app, model }: Transaction, child: Obj, i: number, ctx: Obj): Planned | Refusal {
    const kind = typeof child.kind === 'string' ? child.kind : '';
    if (!TRANSACTION_CHILD_KINDS.includes(kind)) {
        return refuse(`${label(i, kind || 'unknown')}: a transaction holds only create_record, update_record and delete_record. Nothing was saved.`, 'transaction_invalid');
    }
    const found = tableFor(d, model, child, i, kind);
    if ('ok' in found) return found;
    const { table } = found;
    const viewer = d.shared.writeViewer(ctx);
    const role = viewer.role ?? null;
    const scope = d.shared.buildServerScope(ctx);
    const resultVar = typeof child.resultVar === 'string' && child.resultVar ? child.resultVar : null;
    if (kind === 'create_record') {
        d.rls.assertCanWrite(table, role, 'create');
        const values = applyFieldRules(table, d.shared.resolveValues(child.values, ctx, scope), { op: 'create', viewerId: viewer.id, role });
        const c = d.queryCompiler.compileInsert(table, values, { createdBy: viewer.id ?? null, orgId: app.organizationId || null });
        return { kind, table, statement: { sql: c.sql, params: c.params }, result: { id: c.id, created: true }, expectedUpdatedAt: null, resultVar, values };
    }
    const target = { table, child, i, kind, ctx, scope, viewer, resultVar };
    return child.filter == null ? planById(d, target) : planFilterChild(d, target);
}

function planById(d: Deps, { table, child, i, kind, ctx, scope, viewer, resultVar }: WriteTarget): Planned | Refusal {
    const role = viewer.role ?? null;
    const recordId = d.shared.coerceRecordId(d.shared.resolveBinding(child.recordId, ctx, scope));
    if (!recordId) return refuse(`${label(i, kind)}: Record not found. Nothing was saved.`, 'transaction_rolled_back');
    const op = kind === 'update_record' ? 'update' : 'delete';
    d.rls.assertCanWrite(table, role, op);
    const filter = d.rls.compileAccessFilter(table, role, viewer, op);
    if (kind === 'update_record') {
        const values = applyFieldRules(table, d.shared.resolveValues(child.values, ctx, scope), { op: 'update', role });
        const raw = child.expectedUpdatedAt !== undefined ? d.shared.resolveBinding(child.expectedUpdatedAt, ctx, scope) : null;
        const expectedUpdatedAt = typeof raw === 'string' && raw ? raw : null;
        const c = d.queryCompiler.compileUpdate(table, recordId, values, filter, { expectedUpdatedAt });
        return { kind, table, statement: { sql: c.sql, params: c.params, expectChanges: true }, result: { id: recordId, updated: true, changes: 1 }, expectedUpdatedAt, resultVar, values };
    }
    const c = d.queryCompiler.compileDelete(table, recordId, filter);
    return { kind, table, statement: { sql: c.sql, params: c.params, expectChanges: true }, result: { id: recordId, deleted: true, changes: 1 }, expectedUpdatedAt: null, resultVar };
}

/** A filter-mode update/delete child: one limited set-based statement, or a blocked no-op. */
function planFilterChild(d: Deps, c: WriteTarget): Planned | Refusal {
    const op = c.kind === 'update_record' ? 'update' : 'delete';
    const role = c.viewer.role ?? null;
    d.rls.assertCanWrite(c.table, role, op);
    const { resolveStrictFilters, WriteFilterError } = nodeRequire('./writeTarget.mts') as typeof import('./writeTarget.mts');
    let strict;
    try {
        strict = resolveStrictFilters(c.child.filter, (b) => d.shared.resolveBinding(b, c.ctx, c.scope));
    } catch (e) {
        if (e instanceof WriteFilterError) return refuse(`${label(c.i, c.kind)}: ${e.message} Nothing was saved.`, 'transaction_invalid');
        throw e;
    }
    const base = { kind: c.kind, table: c.table, expectedUpdatedAt: null, resultVar: c.resultVar, bulk: true };
    if (strict.blocked) {
        const note = `${label(c.i, c.kind)}: the filter value for "${strict.field}" was empty, so no rows were changed.`;
        return { ...base, statement: null, result: { changed: 0 }, note };
    }
    const access = d.rls.compileAccessFilter(c.table, role, c.viewer, op);
    const limit = d.bulk.clampBulkLimit(c.child.limit);
    const values = op === 'update' ? applyFieldRules(c.table, d.shared.resolveValues(c.child.values, c.ctx, c.scope), { op: 'update', role }) : undefined;
    const compiled = values
        ? d.bulk.compileUpdateMatching(c.table, values, strict.filters, access, { limit })
        : d.bulk.compileDeleteMatching(c.table, strict.filters, access, { limit });
    return { ...base, values, statement: { sql: compiled.sql, params: compiled.params }, result: { changed: 0 } };
}

function missingVersion(step: Obj, child: Obj, planned: Planned): boolean {
    return (step.prepareFiles === true || step.groupRows === true) && planned.kind === 'update_record'
        && child.expectedUpdatedAt !== undefined && !planned.expectedUpdatedAt;
}

/** Plan every child in order with the result variables of earlier children. */
function planAll(tx: Transaction, children: unknown[], ctx: Obj): { plan: Planned[]; vars: Obj } | Refusal {
    const { d, step } = tx;
    const plan: Planned[] = [];
    const vars: Obj = {};
    const baseVars = isObject(ctx.vars) ? ctx.vars : {};
    const operations = expandGroups(step, children, binding => d.shared.resolveBinding(binding, ctx, d.shared.buildServerScope(ctx)));
    if (typeof operations === 'string') return refuse(operations, 'transaction_invalid');
    const prefix = Array.isArray(step.steps) ? step.steps.length - children.length : 0;
    let bytes = 0;
    for (const { child, position, item, index, aliases } of operations) {
        const scope = { ...ctx, ...(item ? { item, index } : {}), vars: { ...baseVars, ...vars, ...aliases } };
        const planned = planChild(tx, child, prefix + position, scope);
        if ('ok' in planned) return planned;
        if (step.groupRows === true && planned.statement) {
            bytes += Buffer.byteLength(JSON.stringify(planned.statement.params));
            if (bytes > MAX_GROUP_BYTES) return refuse('The grouped changes exceed 4 MiB. Nothing was saved.', 'transaction_too_large');
        }
        if (missingVersion(step, child, planned)) {
            return refuse('The record version is missing. Refresh it before submitting.', 'transaction_invalid');
        }
        planned.position = prefix + position;
        planned.grouped = !!item;
        plan.push(planned);
        if (planned.resultVar) vars[planned.resultVar] = planned.result;
    }
    return { plan, vars };
}

async function assertQuotas(d: Deps, app: App, plan: Planned[]): Promise<void> {
    // Every create of the batch counts: per table, and in total for the app-wide cap.
    const created = new Map<string, number>();
    for (const p of plan) if (p.kind === 'create_record') created.set(p.table.key, (created.get(p.table.key) ?? 0) + 1);
    const total = [...created.values()].reduce((a, b) => a + b, 0);
    for (const [name, n] of created) await d.quota.assertRowQuota(app, name, n, total);
    if (plan.some((p) => p.kind !== 'delete_record')) await d.quota.assertDbByteQuota(app);
}

/** The batch failed: name the child, and say that nothing was kept. */
function rolledBack(d: Deps, e: unknown, plan: Planned[], step: Obj): Refusal | ReturnType<Deps['describeStepError']> {
    const err = e as { code?: unknown; statementIndex?: unknown };
    if (err?.code === 'transaction_duplicate') return refuse('This submission was already saved. No record changes were repeated.', 'transaction_duplicate');
    if (err && err.code === 'batch_no_rows' && Number.isInteger(err.statementIndex)) {
        // The batch counts only the children that compiled to a statement.
        const ran = plan.filter((x) => x.statement);
        const p = ran[err.statementIndex as number];
        const i = p?.position ?? (err.statementIndex as number);
        const why = p && p.expectedUpdatedAt
            ? 'This record was changed by someone else — refresh and try again.'
            : 'Record not found.';
        return refuse(`${label(i, p ? p.kind : 'unknown')}: ${why} Nothing was saved.`, 'transaction_rolled_back');
    }
    const described = d.describeStepError(e, step);
    return { ...described, error: `${described.error} Nothing was saved.` };
}

/** After the commit: the rows the children wrote get their derived values (see the header). */
async function deriveAfter(d: Deps, app: App, model: unknown, plan: Planned[]): Promise<void> {
    const writes = new Map<Table, { rows: Array<{ id: string; values: Obj }>; stale: boolean }>();
    for (const p of plan) {
        if (!p.statement || p.kind === 'delete_record' || !d.derive().hasWriteDerive(p.table)) continue;
        const entry = writes.get(p.table) ?? { rows: [], stale: false };
        writes.set(p.table, entry);
        if (p.bulk) entry.stale = true;
        else if (typeof p.result.id === 'string' && p.values) entry.rows.push({ id: p.result.id, values: p.values });
    }
    for (const [table, { rows, stale }] of writes) {
        const ctx = { app, model, table };
        if (stale) await d.derive().markTableStale(ctx);
        try { await d.derive().rederiveRows(ctx, rows); } catch {
            await d.derive().markTableStale(ctx);
        }
    }
}

/**
 * Run a `transaction` step. Throws only what the dispatcher maps itself (an
 * access refusal, a compile error, a quota error, before anything is written);
 * a failure of the batch is answered here, naming the child.
 */
export async function transactionStep(app: App, model: unknown, step: Obj, ctx: Obj = {}, deps?: Partial<Deps>): Promise<Obj> {
    const d: Deps = { ...defaultDeps(), ...(deps ?? {}) };
    const children = Array.isArray(step.steps) ? step.steps : [];
    if (!children.length && step.idempotencyKey === undefined && step.prepareFiles !== true && step.groupRows !== true) return { ok: true, result: { results: [], vars: {}, count: 0 } };
    if (children.length > MAX_TRANSACTION_STEPS) {
        return refuse(`A transaction holds at most ${MAX_TRANSACTION_STEPS} steps; this one has ${children.length}. Nothing was saved.`, 'transaction_too_many');
    }
    const operation = submissionKey(d, step, ctx);
    if (typeof operation === 'object') return operation;
    const tx = { d, app, model, step, operation };
    if (step.groupRows === true && !submissionActor(app, ctx, d.shared.writeViewer(ctx))) return refuse('A grouped submission requires an identified viewer.', 'transaction_invalid');
    if (step.prepareFiles === true) {
        const viewer = d.shared.writeViewer(ctx);
        const preflight = (writes: Obj[]) => {
            for (const [i, raw] of writes.entries()) {
                const child = groupTemplate(raw) ?? raw;
                const found = tableFor(d, model, child, i, String(child.kind));
                if ('ok' in found) return found;
                d.rls.assertCanWrite(found.table, viewer.role, child.kind === 'create_record' ? 'create' : 'update');
            }
            return null;
        };
        return withTransactionFiles({ app, model, step, ctx, viewer }, preflight, (writes, scope, files) =>
            commitRecords(tx, scope, writes, files));
    }
    return commitRecords(tx, ctx, children);
}

async function commitRecords(tx: Transaction, ctx: Obj, children: unknown[], files?: Obj): Promise<Obj> {
    const { d, app, model, step, operation } = tx;
    const planned = planAll(tx, children, ctx);
    if ('ok' in planned) return planned;
    const { plan, vars } = planned;
    const invalid = refusedSubmission(operation, plan) || ((files || step.groupRows === true) && checkSubmissionReferences(plan, files));
    if (invalid) return invalid;
    await assertQuotas(d, app, plan);
    const ran = plan.filter((p) => p.statement);
    let outcomes: unknown[];
    try {
        const viewer = d.shared.writeViewer(ctx);
        const reviews = ran.flatMap(p => reviewOf(p.table, p.result.id, p.expectedUpdatedAt));
        outcomes = ran.length ? await withRecordUploads(app, { model, viewer }, ran, () =>
            asWriter(app.id, viewer, reviews, () =>
                d.execSegments(d.db, app, segmentsOf(ran), { source: ctx.writeSource, viewer }), { operation })) : [];
    } catch (e) {
        return rolledBack(d, e, plan, step);
    }
    // A filter-mode child's result is the number of rows its statement changed.
    ran.forEach((p, k) => {
        if (!p.bulk) return;
        const o = Array.isArray(outcomes) ? outcomes[k] as { changes?: unknown } | undefined : undefined;
        p.result.changed = Number(o && o.changes) || 0;
    });
    const notes = plan.map((p) => p.note).filter((n): n is string => !!n);
    await bookkeeping(d.records, app, plan);
    try {
        await deriveAfter(d, app, model, plan);
    } catch (e) {
        nodeRequire('../../utils/bestEffort').bestEffort('appStudio/transactionStep:deriveAfter', e);
        notes.push('The records were saved. Some derived fields may need a refresh.');
    }
    return savedResult(plan, notes, vars, files);
}
