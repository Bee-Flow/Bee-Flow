// @typecheck
'use strict';

/**
 * One app's data model with measures, and its tables on Postgres (PGlite), for the tests that
 * compile AND run a measure query (core/dataEngine/measures/*.test.js, appStudio/measureRead).
 *
 *   countries ← customers ← orders     staff (salary readable by "manager" only)
 *
 * Roles: "manager" reads everything; "member" reads every order and every staff row but no
 * customer, and not the salary column. The owner reads all.
 *
 *   const world = await openMeasureWorld();     // { model, engine, run(query, who), insert, buildCalendar, close }
 *   const { rows } = await world.run({ kind: 'measures', measures: ['revenue'] }, OWNER);
 */

const { ddlForTable } = require('../core/dataEngine/dataModel/ddl');
const { pgEngine } = require('./appEngines');

const READ_ALL = { read: 'all', create: true, update: 'all', delete: 'all' };

const COUNTRIES = { id: 'tbl_cty001', key: 'countries', name: 'Countries', fields: [{ id: 'fld_ctynm', key: 'name', type: 'text' }],
    access: { default: 'none', roles: { manager: READ_ALL } } };
const CUSTOMERS = { id: 'tbl_cus001', key: 'customers', name: 'Customers',
    fields: [
        { id: 'fld_cusnm', key: 'name', type: 'text' },
        { id: 'fld_cusrg', key: 'region', type: 'text' },
        { id: 'fld_cusct', key: 'country', type: 'relation', relation: { table: 'tbl_cty001' } },
    ],
    access: { default: 'none', roles: { manager: READ_ALL } } };
const ORDERS = { id: 'tbl_ord001', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_ordam', key: 'amount', type: 'number' },
        { id: 'fld_ordco', key: 'cost', type: 'number' },
        { id: 'fld_ordst', key: 'status', type: 'text' },
        { id: 'fld_ordon', key: 'ordered_on', type: 'date' },
        { id: 'fld_ordcu', key: 'customer', type: 'relation', relation: { table: 'tbl_cus001' } },
    ],
    access: { default: 'none', roles: { manager: READ_ALL, member: READ_ALL } } };
const STAFF = { id: 'tbl_stf001', key: 'staff', name: 'Staff',
    fields: [
        { id: 'fld_stfnm', key: 'name', type: 'text' },
        { id: 'fld_stfsl', key: 'salary', type: 'number', access: { read: ['manager'] } },
    ],
    access: { default: 'none', roles: { manager: READ_ALL, member: READ_ALL } } };

const MEASURES = [
    { id: 'msr_000001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', format: { style: 'currency', currency: 'EUR' } },
    { id: 'msr_000002', key: 'cost_total', table: 'orders', agg: { fn: 'sum', field: 'cost' } },
    { id: 'msr_000003', key: 'order_count', table: 'orders', agg: { fn: 'count' } },
    { id: 'msr_000004', key: 'paid_revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'paid' }] },
    { id: 'msr_000005', key: 'net', table: 'orders', agg: { fn: 'sum', expr: 'amount - coalesce(cost, 0)' } },
    { id: 'msr_000006', key: 'latest_amount', table: 'orders', agg: { fn: 'last', field: 'amount', orderBy: 'ordered_on', per: ['customer'] } },
    { id: 'msr_000007', key: 'north_revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ path: 'customer.region', op: 'eq', value: 'north' }] },
    { id: 'msr_000008', key: 'margin', calc: '(revenue - cost_total) / revenue', format: { style: 'percent' } },
    { id: 'msr_000009', key: 'forecast', calc: 'revenue * (1 + growth)', params: [{ name: 'growth', type: 'number', default: 0.1 }] },
    { id: 'msr_000010', key: 'per_nothing', calc: 'revenue / (revenue - revenue)' },
    { id: 'msr_000011', key: 'salary_total', table: 'staff', agg: { fn: 'sum', field: 'salary' } },
    { id: 'msr_000012', key: 'staff_count', table: 'staff', agg: { fn: 'count' } },
    { id: 'msr_000013', key: 'north_share', calc: 'north_revenue / revenue' },
];

/** A fresh copy of the model (tests change their own). */
function measureModel() {
    return JSON.parse(JSON.stringify({
        modelVersion: 2,
        roles: [{ key: 'manager', name: 'Manager' }, { key: 'member', name: 'Member' }],
        tables: [COUNTRIES, CUSTOMERS, ORDERS, STAFF],
        measures: MEASURES,
    }));
}

const OWNER = Object.freeze({ role: 'owner', viewer: { id: 'u1' } });
const MANAGER = Object.freeze({ role: 'manager', viewer: { id: 'u2' } });
const MEMBER = Object.freeze({ role: 'member', viewer: { id: 'u3' } });

const ROWS = {
    countries: [{ id: 'cty_nl', name: 'Netherlands' }, { id: 'cty_be', name: 'Belgium' }],
    customers: [
        { id: 'cus_a', name: 'Alpha', region: 'north', country: 'cty_nl' },
        { id: 'cus_b', name: 'Bravo', region: 'south', country: 'cty_be' },
    ],
    orders: [
        { id: 'ord_1', amount: 100, cost: 60, status: 'paid', ordered_on: '2026-01-05', customer: 'cus_a' },
        { id: 'ord_2', amount: 50, cost: null, status: 'open', ordered_on: '2026-01-20', customer: 'cus_a' },
        { id: 'ord_3', amount: 200, cost: 120, status: 'paid', ordered_on: '2026-02-03', customer: 'cus_b' },
        { id: 'ord_4', amount: 30, cost: 10, status: 'paid', ordered_on: '2026-02-14', customer: 'cus_b' },
    ],
    staff: [{ id: 'stf_1', name: 'Ann', salary: 4000 }, { id: 'stf_2', name: 'Bob', salary: 3000 }],
};

/** INSERT one row of `table` (the system columns: owner `row.created_by` or u1, organisation o1). */
function insertSql(table, row) {
    const own = Object.keys(row).filter((k) => k !== 'id' && k !== 'created_by');
    const cols = ['id', 'created_by', 'org_id', ...own];
    const values = [row.id, row.created_by ?? 'u1', 'o1', ...own.map((k) => row[k])];
    return { sql: `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params: values };
}

/**
 * The model's tables on a fresh PGlite, seeded. `run(query, who)` compiles the query for `who`
 * and runs it; `compile` is the compiler itself, for a test that reads the SQL.
 */
async function openMeasureWorld({ schema = null, model: given = null, rows: seed = ROWS } = {}) {
    const { compileMeasureQuery } = await import('../core/dataEngine/measures/measureCompiler.mts');
    const { calendarOf, calendarBuildStatements, calendarStamp } = await import('../core/dataEngine/measures/calendarTable.mts');
    const engine = pgEngine();
    await engine.exec("SET TIME ZONE 'UTC'");
    if (schema) await engine.exec(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    const model = given ?? measureModel();
    for (const table of model.tables) await engine.exec(ddlForTable(table, { dialect: 'pg' }));
    /** Insert rows per table key (`created_by` names another owner). */
    const insert = async (rowsByTable) => {
        for (const [table, rows] of Object.entries(rowsByTable)) {
            for (const row of rows) { const ins = insertSql(table, row); await engine.query(ins.sql, ins.params); }
        }
    };
    await insert(seed);
    /** (Re)build `_bf_calendar` from the model's calendar, as the calendar job does. */
    const buildCalendar = async (m = model) => {
        const cal = calendarOf(m);
        if (cal) for (const statement of calendarBuildStatements(cal, calendarStamp(m))) await engine.exec(statement);
    };
    await buildCalendar();
    /** `opts.today` (YYYY-MM-DD) fixes the day relative ranges and `toDate` count from. */
    const run = async (query, who, m = model, opts = {}) => {
        const compiled = compileMeasureQuery(m, query, who, opts);
        if (!compiled.sql) return { compiled, rows: [] };
        const { rows } = await engine.query(compiled.sql, compiled.params);
        return { compiled, rows };
    };
    return { model, engine, run, insert, buildCalendar, compile: compileMeasureQuery, close: () => engine.close() };
}

/**
 * A measure world with the answer cache next to it on its own PGlite (`pg`, from usePglitePool()):
 * the cache store over a studio_apps row 'app-1'. Returns { world, cache }.
 */
async function openCachedMeasureWorld(pg) {
    const { makeMeasureCacheStore, MEASURE_CACHE_DDL } = require('../stores/studioAppData/measureCache.mts');
    const world = await openMeasureWorld();
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('app-1')");
    for (const sql of MEASURE_CACHE_DDL) await pg.exec(sql);
    return { world, cache: makeMeasureCacheStore({ query: (sql, params) => pg.query(sql, params) }) };
}

module.exports = { openCachedMeasureWorld, measureModel, openMeasureWorld, insertSql, OWNER, MANAGER, MEMBER, ROWS };
