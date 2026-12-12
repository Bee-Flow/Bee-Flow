/**
 * The test data of an app as the Tests view, the AI builder and MCP read and write it: the rows of
 * each table and the personas of one set (goLive/fixtures.mts, goLive/personas.mts), and the edge
 * rows the code proposes from the data model (goLive/edgeRows.mts). Never a row of the app: the
 * AI writes test data from the data model alone, and nothing here reads the app's own rows.
 *
 *   readTestData     every table of the model with its fields and its test rows, the personas, the
 *                    roles a persona can have, and the row limit
 *   writeTestData    the rows of one or more tables and/or the personas of a set, checked against
 *                    the model and the roles, within STUDIO_APP_TEST_FIXTURE_ROWS
 *   proposeTestData  edge rows per table (not saved) and, for the AI, the fields of each table as
 *                    the frame for ordinary rows of its own
 *
 * Who: whoever may edit the app (canWriteStudioApp; a builder through the routes' own check).
 * Audit rows carry counts only, never a value.
 */

import { defaultTestDeps, editableApp } from './runTests.mts';
import type { TestDeps } from './testTypes.mts';
import { DEFAULT_SET, capProblem, checkRows, fixtureRowsMax, partBytesProblem, readSet, refProblem, tablesOf, testDataOf } from '../goLive/fixtures.mts';
import type { Obj, Problem, Row } from '../goLive/fixtures.mts';
import { checkPersonas } from '../goLive/personas.mts';
import { edgeRowsFor } from '../goLive/edgeRows.mts';
import { roleKeysOf } from '../goLive/defWalk.mts';
import { EVERYONE_ROLE } from '../goLive/names.mts';
import { fixtureStore } from '../goLive/twinDeps.mts';
import type { TestFixtureStore } from '../../stores/studioApp/testFixtures.mts';

export type TestDataDeps = TestDeps & { fixtures?: () => TestFixtureStore };

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const fixturesOf = (deps: TestDataDeps): TestFixtureStore => (deps.fixtures ?? fixtureStore)();

type Loaded = { app: { id: string; userId: string; name?: string | null; organizationId?: string | null }; def: Obj; model: Obj };

async function load(appId: string, userId: string, deps: TestDataDeps): Promise<Loaded | { error: string; status?: number }> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    let model: unknown = null;
    try { model = (await deps.run.getDataModel(app.id, app.userId) as { model?: unknown } | null)?.model ?? null; } catch { model = null; }
    return { app, def: isObject(app.definition) ? app.definition : {}, model: isObject(model) ? model : {} };
}

/** The fields of a table as the grid and the AI read them: key, name, type, choices, required. */
function fieldsOf(fields: Obj[]): Obj[] {
    return fields.map((f) => ({
        key: f.key, name: typeof f.name === 'string' && f.name ? f.name : f.key, type: f.type ?? 'text',
        ...(Array.isArray(f.options) ? { options: f.options } : {}), ...(f.required === true ? { required: true } : {}),
        ...(isObject(f.relation) ? { relation: { table: f.relation.table } } : {}),
    }));
}

/**
 * The roles a persona can have: the app's own, by the name a person gave them. The built-in role of
 * everyone who opens the app has no name of its own (`everyone`: the screen names it).
 */
function rolesOf(def: Obj, model: Obj): Array<{ key: string; name: string; everyone?: true }> {
    const names = new Map<string, string>();
    for (const r of Array.isArray(model.roles) ? model.roles : []) if (isObject(r) && typeof r.key === 'string' && typeof r.label === 'string' && r.label) names.set(r.key, r.label);
    for (const r of Array.isArray(def.roles) ? def.roles : []) if (isObject(r) && typeof r.id === 'string' && typeof r.name === 'string' && r.name) names.set(r.id, r.name);
    return roleKeysOf(def, model).filter((k) => k !== 'owner').map((key) => (key === EVERYONE_ROLE && !names.has(key) ? { key, name: '', everyone: true as const } : { key, name: names.get(key) ?? key }));
}

export async function readTestData(appId: string, userId: string, rawSet: unknown, deps: TestDataDeps): Promise<Obj> {
    const set = readSet(rawSet);
    if (typeof set !== 'string') return set;
    const loaded = await load(appId, userId, deps);
    if ('error' in loaded) return loaded;
    const parts = await fixturesOf(deps).listFixtures(loaded.app.id);
    const data = testDataOf(parts, set);
    const tables = tablesOf(loaded.model).map((t) => ({ id: t.id, key: t.key, name: t.name, fields: fieldsOf(t.fields), rows: data.tables[t.id] ?? [] }));
    const sets = [...new Set([DEFAULT_SET, ...parts.map((p) => p.setKey)])];
    return {
        ok: true, set, sets, tables, personas: data.personas, roles: rolesOf(loaded.def, loaded.model),
        rows: parts.filter((p) => p.part === 'rows').reduce((n, p) => n + p.count, 0), maxRows: fixtureRowsMax(), updatedAt: data.updatedAt,
    };
}

export type WriteInput = { set?: unknown; tables?: unknown; personas?: unknown };

/** The checked rows of the tables a write names, or the first problem. */
function checkedTables(model: Obj, raw: unknown): Array<{ tableId: string; name: string; rows: Row[] }> | Problem {
    if (raw === undefined || raw === null) return [];
    if (!isObject(raw)) return { error: 'tables holds the rows per table: { "<table>": [ { field: value }, ... ] }.', key: 'studio_tests.err_data_rows', values: { table: '' } };
    const out: Array<{ tableId: string; name: string; rows: Row[] }> = [];
    for (const [ref, rows] of Object.entries(raw)) {
        const checked = checkRows(model, ref, rows);
        if ('error' in checked) return checked;
        out.push({ tableId: checked.table.id, name: checked.table.name, rows: checked.rows });
    }
    return out;
}

export async function writeTestData(appId: string, userId: string, input: WriteInput, deps: TestDataDeps): Promise<Obj> {
    const set = readSet(input.set);
    if (typeof set !== 'string') return set;
    const loaded = await load(appId, userId, deps);
    if ('error' in loaded) return loaded;
    const tables = checkedTables(loaded.model, input.tables);
    if ('error' in tables) return tables;
    const personas = input.personas === undefined ? null : checkPersonas(input.personas, loaded.def, loaded.model);
    if (personas && 'error' in personas) return personas;
    const store = fixturesOf(deps);
    const parts = await store.listFixtures(loaded.app.id);
    for (const t of tables) {
        const big = partBytesProblem(t.name, t.rows);
        if (big) return big;
    }
    // Every relation of the set as it would be: a name of a row of the test data, never a loose value.
    const setRows: Record<string, Row[]> = Object.fromEntries(parts.filter((p) => p.part === 'rows' && p.setKey === set).map((p) => [p.tableId, p.data as Row[]]));
    for (const t of tables) setRows[t.tableId] = t.rows;
    const badRef = refProblem(loaded.model, setRows);
    if (badRef) return badRef;
    // The row limit over every set, checked and written under a lock of the app.
    const writes = [
        ...tables.map((t) => ({ ref: { setKey: set, part: 'rows' as const, tableId: t.tableId }, data: t.rows })),
        ...(personas ? [{ ref: { setKey: set, part: 'personas' as const, tableId: '' }, data: personas.personas }] : []),
    ];
    const written = await store.putPartsCapped(loaded.app.id, writes, userId, fixtureRowsMax());
    if ('over' in written) return capProblem(written.over) ?? { error: 'Too many rows of test data.', status: 413 };
    await deps.audit('studio_app_test_data_saved', { tables: tables.length, rows: tables.reduce((n, t) => n + t.rows.length, 0), personas: personas ? personas.personas.length : null }, loaded.app as Parameters<TestDeps['audit']>[2], userId);
    return readTestData(appId, userId, set, deps);
}

// ── As tools (app_propose_test_data, app_upsert_test_data: MCP and the AI builder) ─────────────

const appIdOf = (args: unknown): string => (isObject(args) && typeof args.appId === 'string' ? args.appId.trim() : '');

/** app_propose_test_data: edge rows and the frame of each table; nothing is saved. */
export async function proposeTestDataTool(args: unknown, userId: string, deps: TestDataDeps = defaultTestDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    if (!appIdOf(a)) return { error: 'app_propose_test_data needs an appId.' };
    return proposeTestData(appIdOf(a), userId, { tables: a.tables, rows: a.rows }, deps);
}

/** app_upsert_test_data: rows per table and/or personas of a set, written as test data. */
export async function upsertTestDataTool(args: unknown, userId: string, deps: TestDataDeps = defaultTestDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    if (!appIdOf(a)) return { error: 'app_upsert_test_data needs an appId.' };
    if (a.rows === undefined && a.personas === undefined) return { error: 'Give rows ({ "<table>": [ rows ] }) and/or personas to write.' };
    const out = await writeTestData(appIdOf(a), userId, { set: a.set, tables: a.rows, personas: a.personas }, deps);
    if (typeof out.error === 'string') return out;
    // Counts, not the rows back: the AI wrote them.
    const tables = Array.isArray(out.tables) ? out.tables as Obj[] : [];
    return { ok: true, set: out.set, rows: out.rows, maxRows: out.maxRows, tables: tables.map((t) => ({ id: t.id, name: t.name, rows: Array.isArray(t.rows) ? t.rows.length : 0 })), personas: Array.isArray(out.personas) ? out.personas.length : 0 };
}

const MAX_PROPOSED = 20;

export async function proposeTestData(appId: string, userId: string, input: { tables?: unknown; rows?: unknown }, deps: TestDataDeps): Promise<Obj> {
    const loaded = await load(appId, userId, deps);
    if ('error' in loaded) return loaded;
    const wanted = Array.isArray(input.tables) ? new Set(input.tables.filter((x): x is string => typeof x === 'string')) : null;
    const max = typeof input.rows === 'number' && Number.isInteger(input.rows) && input.rows > 0 ? Math.min(input.rows, MAX_PROPOSED) : MAX_PROPOSED;
    const modelTables = (Array.isArray(loaded.model.tables) ? loaded.model.tables : []).filter(isObject);
    const tables = tablesOf(loaded.model)
        .filter((t) => !wanted || wanted.has(t.id) || wanted.has(t.key) || wanted.has(t.name))
        .map((t) => ({ id: t.id, key: t.key, name: t.name, fields: fieldsOf(t.fields), edgeRows: edgeRowsFor(modelTables.find((m) => m.id === t.id), max) }));
    return { ok: true, saved: false, tables, note: 'Edge rows from the field types, not saved. Write ordinary rows from these fields yourself; save with app_upsert_test_data.' };
}
