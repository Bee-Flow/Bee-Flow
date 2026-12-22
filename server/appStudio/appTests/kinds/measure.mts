/**
 * The test kind `measure`: what a measure answers on the app's test data, against numbers a person
 * worked out by hand. The question is the one a report asks (the measure with a split, a period, a
 * variant or a filter), compiled by the measure compiler and run in the app's test copy as the
 * persona the test names, so a measure hidden from a role is left out of its answer here too. The
 * test's own rows (given) are added to the test data for this test only.
 *
 *   target  { measure: '<measure key>' }
 *   spec    { as?: 'persona:<key>',                       who asks (without it: the owner of the test copy)
 *             given?: { <table>: [ { <field>: value } ] }, rows added for this test
 *             query?: { measures?, by?, filters?, params?, sort?, limit?, range?, topN? },
 *             expect: { rows?: { rows, columns?, ordered? },   the answer; a number within a billionth counts as equal
 *                       hidden?: [measure keys] } }            measures the persona may not see
 *
 * A run, in this order:
 *   error stale     the measure is no longer in the data model, or the persona is not in the test data
 *   error           the measure compiler refuses the question
 *   infra           no test copy, or the calendar the question needs is not built: never a pass
 *   failed / passed the expectations against the answer
 */

import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { readTestName, unknownKeyProblem } from '../testSpec.mts';
import { compareRows, isProblem, readGivenTables, readRowsExpectation } from '../../goLive/dataTests.mts';
import type { RowsExpectation } from '../../goLive/dataTests.mts';
import { resolveDeep } from '../../goLive/fixtures.mts';
import { TestDataError } from '../../goLive/twin.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { CheckedSpec, Obj, RunCtx, SpecProblem, TestKind, TestReport } from '../testTypes.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import { copyOf, couldNotRun, finish, isReport, stale } from './dataShared.mts';
import { measureEntryKeys } from '../../../core/dataEngine/measures/measureEntry.mts';

const nodeRequire = createRequire(import.meta.url);

export const MEASURE_SPEC_KEYS: readonly string[] = Object.freeze(['as', 'given', 'query', 'expect']);
const EXPECT_KEYS: readonly string[] = Object.freeze(['rows', 'hidden']);
const QUERY_PARTS: readonly string[] = Object.freeze(['measures', 'by', 'filters', 'params', 'sort', 'limit', 'range', 'topN']);
const KEY_RE = /^[A-Za-z0-9_-]{1,80}$/;
const AS_RE = /^persona:[A-Za-z0-9_-]{1,40}$/;

const measureOf = (target: Obj): string => (typeof target.measure === 'string' ? target.measure : '');

type Expect = { rows?: RowsExpectation; hidden?: string[] };

function readExpect(raw: unknown): Expect | SpecProblem {
    const none: SpecProblem = { error: 'A measure test needs expect: { rows?, hidden? }, at least one of them.', key: 'studio_tests.err_measure_expect' };
    if (!isObject(raw)) return none;
    const extra = unknownKeyProblem(raw, EXPECT_KEYS, 'expect');
    if (extra) return extra;
    const out: Expect = {};
    if (raw.rows !== undefined) {
        const rows = readRowsExpectation(raw.rows, 'expect.rows');
        if ('error' in rows) return rows;
        out.rows = rows;
    }
    if (raw.hidden !== undefined) {
        if (!Array.isArray(raw.hidden) || raw.hidden.length > 50 || raw.hidden.some((k) => typeof k !== 'string' || !KEY_RE.test(k))) return { error: 'expect.hidden is a list of measure keys.', key: 'studio_tests.err_measure_expect' };
        out.hidden = raw.hidden as string[];
    }
    return Object.keys(out).length ? out : none;
}

function check(_def: Obj, target: Obj, args: Obj): CheckedSpec | SpecProblem {
    const named = readTestName(args.name);
    if ('error' in named) return named;
    if (!KEY_RE.test(measureOf(target))) return { error: 'A measure test needs the key of a measure of the app (target: { measure }).' };
    const extra = unknownKeyProblem(args, [...MEASURE_SPEC_KEYS, 'name'], 'spec');
    if (extra) return extra;
    if (args.as !== undefined && (typeof args.as !== 'string' || !AS_RE.test(args.as))) return { error: 'as names a persona of the test data: "persona:<name>".', key: 'studio_tests.err_as' };
    const given = readGivenTables(args.given, 'given');
    if (isProblem(given)) return given;
    if (args.query !== undefined) {
        if (!isObject(args.query)) return { error: 'query is the question: { by?, filters?, params?, sort?, limit?, range?, topN? }.', key: 'studio_tests.err_measure_query' };
        const q = unknownKeyProblem(args.query, QUERY_PARTS, 'query');
        if (q) return q;
    }
    const expect = readExpect(args.expect);
    if ('error' in expect) return expect;
    const spec: Obj = { ...(typeof args.as === 'string' ? { as: args.as } : {}), ...(Object.keys(given).length ? { given } : {}), ...(isObject(args.query) ? { query: args.query } : {}), expect };
    return { name: named.name, spec, mockPaths: [], hints: [] };
}

/** The question as the compiler takes it: the target measure first, then what the test adds. */
export function questionOf(t: { target: Obj; spec: Obj }): Obj {
    const q = isObject(t.spec.query) ? t.spec.query : {};
    const rest = Object.fromEntries(Object.entries(q).filter(([k]) => k !== 'measures'));
    const more = measureEntryKeys(q.measures);
    return { kind: 'measures', measures: [...new Set([measureOf(t.target), ...more])], ...rest };
}

type Answer = Awaited<ReturnType<typeof import('../../measureRead.mts')['runMeasureRead']>>;

async function ask(c: RunCtx, copy: NonNullable<RunCtx['twin']>, viewer: Obj, question: Obj): Promise<Answer> {
    const read = nodeRequire('../../measureRead.mts') as typeof import('../../measureRead.mts');
    const real = read.realDeps();
    // Nothing is kept: no cache, no version of the app's own, no engine check (the copy is on Postgres by construction).
    const deps = { ...real, assertEngine: async () => undefined, cache: null, dataVersions: async () => ({}), queueCalendar: async () => { throw new Error('The calendar of this app is built for the app itself, not for its test copy.'); } } as never;
    const ctx = { model: copy.state.model, role: typeof viewer.role === 'string' ? viewer.role : null, viewer, app: { id: copy.state.twinId, userId: copy.state.ownerId, organizationId: copy.state.organizationId }, ownerScope: copy.state.ownerId };
    void c;
    return read.runMeasureRead(ctx, question as never, { deps });
}

function judge(answer: Answer, expect: Expect, clock: { today: string; now: string }): ExpectationResult[] {
    const out: ExpectationResult[] = [];
    if (expect.rows) {
        const wanted = { ...expect.rows, rows: resolveDeep(expect.rows.rows, clock) as Obj[] };
        out.push(...compareRows('answer.rows', wanted, answer.rows));
    }
    for (const key of expect.hidden ?? []) {
        const left = answer.omitted.includes(key);
        out.push({
            path: `answer.hidden.${key}`, op: 'eq', expected: true, actual: left, pass: left,
            ...(left ? {} : { reason: `The measure ${key} is in the answer, but it was expected to be hidden.`, reasonMsg: { key: 'studio_tests.measure_not_hidden', values: { name: key } } }),
        });
    }
    return out;
}

async function run(c: RunCtx, t: TestRow): Promise<TestReport> {
    const started = c.deps.run.now();
    const key = measureOf(t.target);
    const { measuresOf } = nodeRequire('../../../core/dataEngine/measures/measureCalc.mts') as typeof import('../../../core/dataEngine/measures/measureCalc.mts');
    if (!measuresOf(c.target.model).some((m) => m.key === key)) return stale(c, t, started, `the measure ${JSON.stringify(key)} is not in the data model any more.`);
    const copy = copyOf(c, t, started);
    if (isReport(copy)) return copy;
    const as = typeof t.spec.as === 'string' ? { persona: t.spec.as.slice('persona:'.length) } : null;
    const viewer = await copy.viewerOf(as);
    if (!viewer) return stale(c, t, started, `the persona ${JSON.stringify(as?.persona ?? '')} is not in the test data any more.`);
    const { MeasureQueryError } = nodeRequire('../../../core/dataEngine/measures/measureCompiler.mts') as typeof import('../../../core/dataEngine/measures/measureCompiler.mts');
    try {
        const out = await copy.runTest({ given: isObject(t.spec.given) ? t.spec.given : null, viewer }, async () => ({ value: await ask(c, copy, viewer as unknown as Obj, questionOf(t)), wrote: false }));
        const failures = judge(out.value, isObject(t.spec.expect) ? t.spec.expect as Expect : {}, copy.state.clock).filter((r) => !r.pass);
        return finish(c, t, started, { status: failures.length ? 'failed' : 'passed', failures });
    } catch (e) {
        if (e instanceof TestDataError) return finish(c, t, started, { status: 'error', code: 'test_data', error: e.message });
        if (e instanceof MeasureQueryError) return finish(c, t, started, { status: 'error', code: 'measure_refused', error: `The measure compiler refuses the question: ${e.message}` });
        if ((e as { code?: unknown } | null)?.code === 'calendar_building') return couldNotRun(c, t, started, 'calendar', 'The question reads the calendar of the app, which is built for the app itself and not for its test copy yet.');
        throw e;
    }
}

/** The measures of the model, as the Tests view offers them: key, name, and the table they read with its fields. */
export function measuresForForm(model: unknown): Obj[] {
    const { measuresOf } = nodeRequire('../../../core/dataEngine/measures/measureCalc.mts') as typeof import('../../../core/dataEngine/measures/measureCalc.mts');
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : [];
    return measuresOf(model).filter((m) => typeof m.key === 'string').map((m) => {
        const table = tables.find((x) => x.key === m.table || x.id === m.table);
        const fields = (Array.isArray(table?.fields) ? table.fields : []).filter(isObject).map((f) => ({ key: String(f.key), name: String(f.name ?? f.key), type: String(f.type) }));
        return { key: String(m.key), name: String(m.name ?? m.key), table: table ? String(table.key) : '', tableName: table ? String(table.name ?? table.key) : '', fields };
    });
}

export const measureTestKind: TestKind = {
    kind: 'measure',
    specKeys: MEASURE_SPEC_KEYS,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const measure = typeof target.measure === 'string' ? target.measure : '';
        if (!KEY_RE.test(measure)) return { error: 'A measure test needs the key of a measure of the app (target: { measure }).' };
        return { target: { measure }, targetKey: measure };
    },
    describe(target) {
        const name = measureOf(target);
        return { text: `The measure "${name}"`, key: 'studio_tests.label_measure', values: { name } };
    },
    check,
    isSmoke: () => false,
    expectations(spec) {
        const e = isObject(spec.expect) ? spec.expect : {};
        return ['rows', 'hidden'].filter((k) => e[k] !== undefined).map((k) => ({ path: `answer.${k}`, op: 'eq', value: e[k] }));
    },
    // What the answer is computed from: a changed persona, rows or question can make a failing expectation pass.
    changedParts: (_def, _target, saved, next) => ['as', 'given', 'query'].filter((k) => !isDeepStrictEqual(saved[k] ?? null, next[k] ?? null)),
    run,
};
