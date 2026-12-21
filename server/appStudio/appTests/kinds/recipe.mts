/**
 * The test kind `recipe`: what the recipe of one model table makes of rows it is given. The rows
 * are test data a person (or the assistant) writes for the raw tables the recipe reads; they are put
 * in the app's test copy, the recipe's own statement (core/dataEngine/queryCompilerRecipe.mts, the
 * one a refresh fills the table with) runs there, and its rows are compared with the expected ones.
 * Nothing of the app's own rows is read, and the live model table is never touched.
 *
 *   target  { table: '<model table key>' }
 *   spec    { given: { <raw table>: [ { <field>: value } ] },   what each raw table the recipe reads holds
 *             expect: { rows?: { rows, columns?, ordered? },    whole rows or the named columns; order only when asked
 *                       count?: <rows>,                         a join that doubles rows is a count that is off (and its guard a line of its own)
 *                       totals?: [ { column, by?, is } ] } }    sums, per group when by names a column
 *
 * A run, in this order:
 *   error stale     the table is no longer a model table of the data model
 *   infra           no test copy, a warehouse that is off, or a recipe that cannot compile: never a pass
 *   error           given rows for a table the recipe does not read, or a value its field cannot take
 *   failed / passed the expectations against the rows the recipe gave
 */

import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { readTestName, unknownKeyProblem } from '../testSpec.mts';
import { compareRows, countLine, isProblem, personalColumnsFor, readGivenTables, readRowsExpectation, readTotals, totalLines, warehouseRefusal, wholeNumber } from '../../goLive/dataTests.mts';
import type { RowsExpectation, TotalExpectation } from '../../goLive/dataTests.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { CheckedSpec, Obj, RunCtx, SpecProblem, TestKind, TestReport } from '../testTypes.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { TxRun } from '../../warehouse/erase.mts';
import { copyOf, couldNotRun, finish, isReport, stale } from './dataShared.mts';

const nodeRequire = createRequire(import.meta.url);

export const RECIPE_SPEC_KEYS: readonly string[] = Object.freeze(['given', 'expect']);
const EXPECT_KEYS: readonly string[] = Object.freeze(['rows', 'count', 'totals']);
const KEY_RE = /^[A-Za-z0-9_-]{1,80}$/;

const tableKeyOf = (target: Obj): string => (typeof target.table === 'string' ? target.table : '');
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

type Expect = { rows?: RowsExpectation; count?: number; totals?: TotalExpectation[] };

function readExpect(raw: unknown): Expect | SpecProblem {
    const none: SpecProblem = { error: 'A recipe test needs expect: { rows?, count?, totals? }, at least one of them.', key: 'studio_tests.err_recipe_expect' };
    if (!isObject(raw)) return none;
    const extra = unknownKeyProblem(raw, EXPECT_KEYS, 'expect');
    if (extra) return extra;
    const out: Expect = {};
    if (raw.rows !== undefined) {
        const rows = readRowsExpectation(raw.rows, 'expect.rows');
        if ('error' in rows) return rows;
        out.rows = rows;
    }
    if (raw.count !== undefined) {
        const n = wholeNumber(raw.count);
        if (n === null) return { error: 'expect.count is a whole number, 0 or more.', key: 'studio_tests.err_recipe_expect' };
        out.count = n;
    }
    if (raw.totals !== undefined) {
        const totals = readTotals(raw.totals, 'expect.totals');
        if ('error' in totals) return totals;
        out.totals = totals;
    }
    return Object.keys(out).length ? out : none;
}

function check(_def: Obj, target: Obj, args: Obj): CheckedSpec | SpecProblem {
    const named = readTestName(args.name);
    if ('error' in named) return named;
    if (!KEY_RE.test(tableKeyOf(target))) return { error: 'A recipe test needs the key of a model table of the app (target: { table }).' };
    const extra = unknownKeyProblem(args, [...RECIPE_SPEC_KEYS, 'name'], 'spec');
    if (extra) return extra;
    const given = readGivenTables(args.given, 'given');
    if (isProblem(given)) return given;
    if (!Object.keys(given).length) return { error: 'A recipe test needs given: rows for each raw table the recipe reads.', key: 'studio_tests.err_recipe_given' };
    const expect = readExpect(args.expect);
    if ('error' in expect) return expect;
    return { name: named.name, spec: { given, expect }, mockPaths: [], hints: [] };
}

const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

/** A table of the model by key or id. */
const tableBy = (model: unknown, ref: string): Obj | null => tablesOf(model).find((t) => t.key === ref || t.id === ref) ?? null;

/**
 * What a recipe stands on: the tables under the chain of model tables it reads (raw tables and app
 * tables, where the person gives rows), and the model tables of the chain in the order they are built
 * (each after the tables it reads).
 */
export function chainOf(model: unknown, table: Obj): { leaves: Obj[]; built: Obj[] } {
    const { modelInputsOf, planRecipe } = nodeRequire('../../../core/dataEngine/queryCompilerRecipe.mts') as typeof import('../../../core/dataEngine/queryCompilerRecipe.mts');
    const leaves = new Map<string, Obj>();
    const built: Obj[] = [];
    const seen = new Set<string>();
    const visit = (t: Obj): void => {
        const modelIds = new Set(modelInputsOf(model, t));
        for (const id of planRecipe(model, t).shape?.inputs ?? []) {
            const input = tableBy(model, id);
            if (!input) continue;
            if (!modelIds.has(id)) leaves.set(String(input.id), input);
            else if (!seen.has(id)) { seen.add(id); visit(input); built.push(input); }
        }
    };
    visit(table);
    return { leaves: [...leaves.values()], built };
}

type Prepared = { table: Obj; compiled: { sql: string; params: unknown[]; guards: Array<{ sql: string; params: unknown[]; message: string }> }; leaves: Obj[]; built: Array<{ table: Obj; sql: string; params: unknown[] }>; given: Array<{ table: Obj; rows: Obj[] }> };

const OPEN = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });

/** The recipe's table, its statement, the chain it stands on and the given rows by table; or why it cannot run. */
function prepare(model: unknown, t: TestRow): Prepared | { problem: string; code: string } {
    const { planRecipe, compileRecipe } = nodeRequire('../../../core/dataEngine/queryCompilerRecipe.mts') as typeof import('../../../core/dataEngine/queryCompilerRecipe.mts');
    const { isModelTable } = nodeRequire('../../../core/dataEngine/dataModel/warehouseWords.mts') as typeof import('../../../core/dataEngine/dataModel/warehouseWords.mts');
    const table = tablesOf(model).find((x) => x.key === tableKeyOf(t.target) && isModelTable(x));
    if (!table) return { code: 'stale', problem: `the model table ${JSON.stringify(tableKeyOf(t.target))} is not in the data model any more.` };
    const plan = planRecipe(model, table);
    if (plan.errors.length) return { code: 'recipe_invalid', problem: `The recipe of this table cannot run: ${plan.errors[0]}` };
    const { leaves, built } = chainOf(model, table);
    const given: Prepared['given'] = [];
    for (const [ref, rows] of Object.entries(isObject(t.spec.given) ? t.spec.given : {})) {
        const at = tableBy(model, ref);
        if (!at || ![...leaves, ...built].some((i) => i.id === at.id)) return { code: 'given_unread', problem: `The recipe does not read a table ${JSON.stringify(ref)}: rows given for it would change nothing.` };
        given.push({ table: at, rows: Array.isArray(rows) ? rows.filter(isObject) : [] });
    }
    // A model table of the chain the test gives rows for holds those rows; the others are built from what they read.
    const givenIds = new Set(given.filter((g) => g.rows.length).map((g) => g.table.id));
    const { rowIdKeyOf } = nodeRequire('../../warehouse/rawRows.mts') as typeof import('../../warehouse/rawRows.mts');
    const steps = built.filter((b) => !givenIds.has(b.id)).map((b) => ({ table: b, ...compileRecipe(model, b, { access: OPEN, rowIdKey: rowIdKeyOf(b) }) }));
    return { table, compiled: compileRecipe(model, table, { access: OPEN, rowIdKey: rowIdKeyOf(table) }), leaves, built: steps, given };
}

const fieldsOf = (table: Obj): Obj[] => (Array.isArray(table.fields) ? table.fields.filter(isObject) : []);

/** Rows given for a table: a raw table as a load writes them, any other table through its own fields. */
async function insertGiven(run: TxRun, table: Obj, rows: Obj[]): Promise<string | null> {
    const { mapRow, rawFieldsOf } = nodeRequire('../../warehouse/rawRows.mts') as typeof import('../../warehouse/rawRows.mts');
    const raw = table.layer === 'raw';
    const fields = fieldsOf(table).map((f) => String(f.key));
    for (const [i, row] of rows.entries()) {
        const unknown = Object.keys(row).find((k) => !fields.includes(k));
        if (unknown) return `Row ${i + 1} of ${String(table.name ?? table.key)} has no field ${unknown}.`;
        const id = `tstgiven_${String(table.id)}_${i + 1}`.slice(0, 80);
        if (raw) {
            const typed = rawFieldsOf(table, null);
            const mapped = mapRow(typed, row, `t${i + 1}`);
            if ('rejects' in mapped) return `Row ${i + 1} of ${String(table.name ?? table.key)}: the value of ${mapped.rejects[0].field} is ${mapped.rejects[0].reason}.`;
            const cols = typed.map((f) => qi(f.key));
            await run(
                `INSERT INTO ${qi(String(table.key))} ("id", "created_at", "updated_at", "_bf_key", "_bf_hash", "_bf_run", "_bf_row"${cols.length ? ', ' + cols.join(', ') : ''}) VALUES (?, NOW(), NOW(), ?, 'test', 0, ?${typed.map(() => ', ?').join('')})`,
                [id, `t${i + 1}`, i + 1, ...typed.map((f) => mapped.values[f.key] ?? null)],
            );
        } else {
            const given = Object.keys(row);
            await run(`INSERT INTO ${qi(String(table.key))} ("id", "created_at", "updated_at"${given.map((k) => ', ' + qi(k)).join('')}) VALUES (?, NOW(), NOW()${given.map(() => ', ?').join('')})`, [id, ...given.map((k) => row[k])]);
        }
    }
    return null;
}

/** A model table of the chain built from what it reads, into its own table of the copy. */
async function buildStep(run: Run, step: Prepared['built'][number]): Promise<void> {
    const cols = ['"id"', '"created_at"', '"updated_at"', '"created_by"', ...fieldsOf(step.table).map((f) => qi(String(f.key))), '"org_id"'];
    await run(`INSERT INTO ${qi(String(step.table.key))} (${cols.join(', ')}) SELECT q.*, NULL FROM (${step.sql}) AS q`, step.params);
}

type Ran = { rows: Obj[]; guards: string[] } | { problem: string };
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;

/** The tables of the chain emptied, the given rows in, the chain built, the guards asked, the recipe's statement run; its rows. */
async function runRecipe(run: TxRun, p: Prepared): Promise<Ran> {
    const all = [...new Map([...p.leaves, ...p.built.map((b) => b.table), ...p.given.map((g) => g.table)].map((x) => [String(x.id), x])).values()];
    await run(`TRUNCATE ${all.map((i) => qi(String(i.key))).join(', ')}`);
    for (const { table, rows } of p.given) {
        const problem = await insertGiven(run, table, rows);
        if (problem) return { problem };
    }
    for (const step of p.built) await buildStep(run, step);
    // A guard of a step (a join on keys that repeat) says the recipe would repeat rows: what a refresh stops on, a test fails on.
    const guards: string[] = [];
    for (const g of p.compiled.guards) if (Number((await run(g.sql, g.params)).rows[0]?.n ?? 0) > 0) guards.push(g.message);
    return { rows: (await run(p.compiled.sql, p.compiled.params)).rows, guards };
}

function judge(rows: Obj[], expect: Expect, model: unknown, table: Obj): ExpectationResult[] {
    const out: ExpectationResult[] = [];
    if (expect.count !== undefined) out.push(countLine('table.count', expect.count, rows.length, { key: 'studio_tests.rows_count', en: '{actual} rows came out; {expected} were expected.' }));
    if (expect.rows) out.push(...compareRows('table.rows', expect.rows, rows, personalColumnsFor(model, table)));
    if (expect.totals) out.push(...totalLines('table.totals', expect.totals, rows));
    return out;
}

async function runTest(c: RunCtx, t: TestRow): Promise<TestReport> {
    const started = c.deps.run.now();
    const prepared = prepare(c.target.model, t);
    if ('problem' in prepared) {
        if (prepared.code === 'stale') return stale(c, t, started, prepared.problem);
        return prepared.code === 'given_unread'
            ? finish(c, t, started, { status: 'error', code: prepared.code, error: prepared.problem })
            : couldNotRun(c, t, started, prepared.code, prepared.problem);
    }
    const copy = copyOf(c, t, started);
    if (isReport(copy)) return copy;
    const viewer = await copy.viewerOf(null);
    if (!viewer) return couldNotRun(c, t, started, 'needs_twin', 'The test copy has no owner to run as.');
    const out = await copy.runTest({ viewer }, async () => ({ value: await copy.read((run) => runRecipe(run, prepared)), wrote: true }));
    if ('problem' in out.value) return finish(c, t, started, { status: 'error', code: 'given_invalid', error: out.value.problem });
    const guarded: ExpectationResult[] = out.value.guards.map((message) => ({
        path: 'table.guard', op: 'eq', expected: 'no repeated rows', actual: 'repeated rows', pass: false, reason: message, reasonMsg: { key: 'studio_tests.recipe_guard', values: { why: message } },
    }));
    const failures = [...guarded, ...judge(out.value.rows, isObject(t.spec.expect) ? t.spec.expect as Expect : {}, c.target.model, prepared.table)].filter((r) => !r.pass);
    return finish(c, t, started, { status: failures.length ? 'failed' : 'passed', failures });
}

/** The model tables with a recipe, as the Tests view offers them: key, name, the tables under their chain (where rows are given) and their own fields. */
export function recipesForForm(model: unknown): Obj[] {
    const { planRecipe } = nodeRequire('../../../core/dataEngine/queryCompilerRecipe.mts') as typeof import('../../../core/dataEngine/queryCompilerRecipe.mts');
    const { isModelTable } = nodeRequire('../../../core/dataEngine/dataModel/warehouseWords.mts') as typeof import('../../../core/dataEngine/dataModel/warehouseWords.mts');
    const form = (f: Obj): Obj => ({ key: String(f.key), name: String(f.name ?? f.key), type: String(f.type) });
    return tablesOf(model).filter((x) => isModelTable(x) && isObject(x.recipe) && !planRecipe(model, x).errors.length).map((table) => ({
        key: String(table.key), name: String(table.name ?? table.key),
        inputs: chainOf(model, table).leaves.map((leaf) => ({ key: String(leaf.key), name: String(leaf.name ?? leaf.key), fields: fieldsOf(leaf).map(form) })),
        fields: fieldsOf(table).map(form),
    }));
}

export const recipeTestKind: TestKind = {
    kind: 'recipe',
    specKeys: RECIPE_SPEC_KEYS,
    ownerOnly: true,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const table = typeof target.table === 'string' ? target.table : '';
        if (!KEY_RE.test(table)) return { error: 'A recipe test needs the key of a model table of the app (target: { table }).' };
        return { target: { table }, targetKey: table };
    },
    describe(target) {
        const name = tableKeyOf(target);
        return { text: `The recipe of "${name}"`, key: 'studio_tests.label_recipe', values: { name } };
    },
    check,
    isSmoke: () => false,
    expectations(spec) {
        const e = isObject(spec.expect) ? spec.expect : {};
        return ['rows', 'count', 'totals'].filter((k) => e[k] !== undefined).map((k) => ({ path: `table.${k}`, op: 'eq', value: e[k] }));
    },
    changedParts: (_def, _target, saved, next) => (isDeepStrictEqual(saved.given ?? null, next.given ?? null) ? [] : ['given']),
    refusal: (orgId) => warehouseRefusal(orgId),
    run: runTest,
};
