/**
 * The test kind `load`: what the load of one source makes of rows it is given. The rows are
 * the sample a person (or the assistant) writes as test data; no connection is opened and no source
 * runs: the load run of the warehouse (warehouse/loadRun.mts) reads them instead of the source and
 * writes the raw table of the app's test copy, and the test reads that table and the rejects back.
 *
 *   target  { source: '<source id>' }
 *   spec    { input: [ { <source field>: value } ],      the rows the source gives (cap: STUDIO_APP_DATA_TEST_ROWS)
 *             expect: { inserted?, rejected?,            counts of the run
 *                       rows?: { rows, columns?, ordered? },       the raw table afterwards ("_key": the source key)
 *                       rejects?: { rows, columns?, ordered? } } } the rejects: rowKey, field, reason, cellText
 *
 * A run, in this order:
 *   error stale     the source is no longer in the data model, or has no load
 *   infra           no test copy, or a warehouse that is off: never a pass
 *   failed          the run did not end done, or an expectation does not hold
 *   passed          every expectation holds
 * The warehouse writes in the copy only; the load tables it makes there are dropped after the test.
 */

import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { readTestName, unknownKeyProblem } from '../testSpec.mts';
import { compareRows, countLine, personalColumnsFor, readRowList, readRowsExpectation, warehouseRefusal, wholeNumber, givenRowsMax } from '../../goLive/dataTests.mts';
import type { RowsExpectation } from '../../goLive/dataTests.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { CheckedSpec, Obj, RunCtx, SpecProblem, TestKind, TestReport } from '../testTypes.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import { copyOf, couldNotRun, dropLoadTables, finish, isReport, stale } from './dataShared.mts';

const nodeRequire = createRequire(import.meta.url);

export const LOAD_SPEC_KEYS: readonly string[] = Object.freeze(['input', 'expect']);
const EXPECT_KEYS: readonly string[] = Object.freeze(['inserted', 'rejected', 'rows', 'rejects']);
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const sourceIdOf = (target: Obj): string => (typeof target.source === 'string' ? target.source : '');

/** The source of the model with a load block, and the raw table it fills. */
function sourceOf(model: unknown, id: string): { connector: Obj; load: Obj; table: Obj } | null {
    const m = isObject(model) ? model : {};
    const connector = (Array.isArray(m.connectors) ? m.connectors : []).find((c): c is Obj => isObject(c) && c.id === id && isObject(c.load));
    if (!connector) return null;
    const load = connector.load as Obj;
    const table = (Array.isArray(m.tables) ? m.tables : []).find((x): x is Obj => isObject(x) && x.id === load.target);
    return table ? { connector, load, table } : null;
}

type Expect = { inserted?: number; rejected?: number; rows?: RowsExpectation; rejects?: RowsExpectation };

function readExpect(raw: unknown): Expect | SpecProblem {
    const bad = (error: string): SpecProblem => ({ error, key: 'studio_tests.err_load_expect' });
    if (!isObject(raw)) return bad('A load test needs expect: { inserted?, rejected?, rows?, rejects? }, at least one of them.');
    const extra = unknownKeyProblem(raw, EXPECT_KEYS, 'expect');
    if (extra) return extra;
    const out: Expect = {};
    for (const k of ['inserted', 'rejected'] as const) {
        if (raw[k] === undefined) continue;
        const n = wholeNumber(raw[k]);
        if (n === null) return bad(`expect.${k} is a whole number, 0 or more.`);
        out[k] = n;
    }
    for (const k of ['rows', 'rejects'] as const) {
        if (raw[k] === undefined) continue;
        const e = readRowsExpectation(raw[k], `expect.${k}`);
        if ('error' in e) return e;
        out[k] = e;
    }
    return Object.keys(out).length ? out : bad('A load test needs expect: { inserted?, rejected?, rows?, rejects? }, at least one of them.');
}

function check(_def: Obj, target: Obj, args: Obj): CheckedSpec | SpecProblem {
    const named = readTestName(args.name);
    if ('error' in named) return named;
    if (!ID_RE.test(sourceIdOf(target))) return { error: 'A load test needs the id of a source of the app (target: { source }).' };
    const extra = unknownKeyProblem(args, [...LOAD_SPEC_KEYS, 'name'], 'spec');
    if (extra) return extra;
    const input = readRowList(args.input, 'input', givenRowsMax(), 'studio_tests.err_data_rows_list');
    if ('error' in input) return input;
    const expect = readExpect(args.expect);
    if ('error' in expect) return expect;
    return { name: named.name, spec: { input, expect }, mockPaths: [], hints: [] };
}

type Answer = { status?: string; errorCode?: string | null; error?: string | null; rowsIn?: number; inserted?: number; rejected?: number };
type Read = { answer: Answer; rows: Obj[]; rejects: Obj[] };

/** The load run on the copy, reading `input` instead of the source; what it wrote, read back. */
async function loadInCopy(c: RunCtx, copy: NonNullable<RunCtx['twin']>, found: NonNullable<ReturnType<typeof sourceOf>>, input: Obj[]): Promise<Read> {
    const { runLoadJob } = nodeRequire('../../warehouse/loadRun.mts') as typeof import('../../warehouse/loadRun.mts');
    const { realGuardDeps } = nodeRequire('../../warehouse/bulkWriteGuard.mts') as typeof import('../../warehouse/bulkWriteGuard.mts');
    const db = nodeRequire('../../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: { kind: string }, f: (run: never) => Promise<T>) => Promise<T> };
    const model = c.target.model as Obj;
    const app = { id: copy.state.twinId, userId: copy.state.ownerId, organizationId: copy.state.organizationId };
    // Nothing of the app's own: no row count, no data version and no byte quota are kept for the copy.
    const guard = { ...realGuardDeps(model), rowCount: async () => 0, bumpCount: async () => undefined, bumpVersion: async () => undefined, assertBytes: async () => undefined };
    const deps = {
        getApp: async () => app, getModel: async () => model, guard: () => guard,
        reader: () => async () => ({ rows: input, next: null }),
        transaction: <T,>(a: typeof app, fn: (run: never) => Promise<T>) => db.transaction(a.userId, a.id, { kind: 'load' }, fn),
    };
    const ctx = { beat: async () => true, stopping: () => false };
    const job = {
        jobId: '1', appId: app.id, orgId: app.organizationId, tableId: String(found.table.id), kind: 'load', lane: 'write' as const,
        sourceId: String(found.connector.id), trigger: 'test', attempt: 1, claimToken: 'test', payload: null,
        counts: { rowsIn: 0, inserted: 0, updated: 0, deleted: 0, rejected: 0 },
    };
    try {
        const answer = await runLoadJob(job, ctx, deps as never) as Answer;
        const key = `"${String(found.table.key).replace(/"/g, '""')}"`;
        const raw = await copy.read((run) => run(`SELECT * FROM ${key} WHERE "_bf_deleted_at" IS NULL ORDER BY "_bf_row" NULLS LAST, "id"`));
        const fields = (Array.isArray(found.table.fields) ? found.table.fields : []).filter(isObject).map((f) => String(f.key));
        const rows = raw.rows.map((r) => ({ _key: r._bf_key, ...Object.fromEntries(fields.map((f) => [f, r[f]])) }));
        const rejects = await copy.read((run) => run(`SELECT row_key AS "rowKey", field, reason, cell_text AS "cellText" FROM "_bf_rejects" ORDER BY row_key, field`)).then((r) => r.rows, () => []);
        return { answer, rows, rejects };
    } finally {
        await copy.read(dropLoadTables).catch(() => undefined);
    }
}

function judge(read: Read, expect: Expect, model: unknown, table: Obj): ExpectationResult[] {
    const out: ExpectationResult[] = [];
    const done = read.answer.status === 'done';
    out.push({
        path: 'load.status', op: 'eq', expected: 'done', actual: read.answer.status ?? null, pass: done,
        ...(done ? {} : { reason: `The load did not finish: ${read.answer.error ?? read.answer.errorCode ?? read.answer.status ?? 'it stopped'}.`, reasonMsg: { key: 'studio_tests.load_not_done', values: { why: String(read.answer.errorCode ?? read.answer.status ?? '') } } }),
    });
    if (expect.inserted !== undefined) out.push(countLine('load.inserted', expect.inserted, read.answer.inserted ?? 0, { key: 'studio_tests.load_inserted', en: '{actual} rows were written; {expected} were expected.' }));
    if (expect.rejected !== undefined) out.push(countLine('load.rejected', expect.rejected, read.answer.rejected ?? 0, { key: 'studio_tests.load_rejected', en: '{actual} rows were rejected; {expected} were expected.' }));
    const personal = personalColumnsFor(model, table);
    if (expect.rows) out.push(...compareRows('table.rows', expect.rows, read.rows, personal));
    if (expect.rejects) out.push(...compareRows('table.rejects', expect.rejects, read.rejects, new Set(['cellText'])));
    return out;
}

async function run(c: RunCtx, t: TestRow): Promise<TestReport> {
    const started = c.deps.run.now();
    const found = sourceOf(c.target.model, sourceIdOf(t.target));
    if (!found) return stale(c, t, started, `the source ${JSON.stringify(sourceIdOf(t.target))} has no load in the data model any more.`);
    const copy = copyOf(c, t, started);
    if (isReport(copy)) return copy;
    const input = Array.isArray(t.spec.input) ? t.spec.input.filter(isObject) : [];
    const expect = isObject(t.spec.expect) ? t.spec.expect as Expect : {};
    const viewer = await copy.viewerOf(null);
    if (!viewer) return couldNotRun(c, t, started, 'needs_twin', 'The test copy has no owner to run as.');
    const out = await copy.runTest({ viewer }, async () => ({ value: await loadInCopy(c, copy, found, input), wrote: true }));
    const failures = judge(out.value, expect, c.target.model, found.table).filter((r) => !r.pass);
    return finish(c, t, started, { status: failures.length ? 'failed' : 'passed', failures });
}

/** The sources of the model that load, as the Tests view offers them: id, name and the raw table they fill. */
export function sourcesForForm(model: unknown): Obj[] {
    const m = isObject(model) ? model : {};
    return (Array.isArray(m.connectors) ? m.connectors : []).filter((c): c is Obj => isObject(c) && isObject(c.load)).map((c) => {
        const load = c.load as Obj;
        const table = (Array.isArray(m.tables) ? m.tables : []).find((x): x is Obj => isObject(x) && x.id === load.target);
        const fields = (Array.isArray(table?.fields) ? table.fields : []).filter(isObject).map((f) => ({ key: String(f.key), name: String(f.name ?? f.key), type: String(f.type) }));
        return { id: String(c.id), name: String(c.name ?? c.id), table: table ? String(table.name ?? table.key) : '', fields, key: Array.isArray(load.key) ? load.key.map(String) : [] };
    });
}

export const loadTestKind: TestKind = {
    kind: 'load',
    specKeys: LOAD_SPEC_KEYS,
    ownerOnly: true,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const source = typeof target.source === 'string' ? target.source : '';
        if (!ID_RE.test(source)) return { error: 'A load test needs the id of a source of the app (target: { source }).' };
        return { target: { source }, targetKey: source };
    },
    describe(target) {
        const id = sourceIdOf(target);
        return { text: `The load of source "${id}"`, key: 'studio_tests.label_load', values: { name: id } };
    },
    check,
    isSmoke: () => false,
    expectations(spec) {
        const e = isObject(spec.expect) ? spec.expect : {};
        const out: Array<{ path: string; op: string; value?: unknown }> = [];
        if (e.inserted !== undefined) out.push({ path: 'load.inserted', op: 'eq', value: e.inserted });
        if (e.rejected !== undefined) out.push({ path: 'load.rejected', op: 'eq', value: e.rejected });
        for (const k of ['rows', 'rejects']) if (e[k] !== undefined) out.push({ path: `table.${k}`, op: 'eq', value: e[k] });
        return out;
    },
    // What the run is given: a changed sample can make a failing expectation pass.
    changedParts: (_def, _target, saved, next) => (isDeepStrictEqual(saved.input ?? null, next.input ?? null) ? [] : ['input']),
    refusal: (orgId) => warehouseRefusal(orgId),
    run,
};
