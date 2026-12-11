'use strict';

/**
 * The measure pipeline on Postgres (PGlite): a fiscal year from April, year-to-date against the
 * year before with and without the same days, an empty month as 0, a leap day and summer time,
 * rolling twelve months, budget per month and department against sales per day and client, a
 * share with a filter and ignore, a top N with the rest in one row, weeks from Sunday, and row
 * access under a role that reads its own rows only.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, OWNER, MEMBER } = require('../../../testUtils/measureWorld.testkit');

const READ_ALL = { read: 'all', create: true, update: 'all', delete: 'all' };
const table = (id, key, fields) => ({ id, key, name: key, fields, access: { default: 'none', roles: { manager: READ_ALL } } });

function pipelineModel() {
    return {
        modelVersion: 2,
        roles: [{ key: 'manager', name: 'Manager' }, { key: 'member', name: 'Member' }],
        calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4, firstYear: 2023, lastYear: 2027 },
        tables: [
            table('tbl_dep001', 'depts', [{ id: 'fld_depnm', key: 'name', type: 'text' }]),
            table('tbl_cli001', 'clients', [
                { id: 'fld_clinm', key: 'name', type: 'text' },
                { id: 'fld_clirg', key: 'region', type: 'text' },
                { id: 'fld_clidp', key: 'dept', type: 'relation', relation: { table: 'tbl_dep001' } },
            ]),
            table('tbl_sal001', 'sales', [
                { id: 'fld_salam', key: 'amount', type: 'number' },
                { id: 'fld_salst', key: 'status', type: 'text' },
                { id: 'fld_salon', key: 'sold_on', type: 'date' },
                { id: 'fld_salat', key: 'sold_at', type: 'datetime' },
                { id: 'fld_salcl', key: 'client', type: 'relation', relation: { table: 'tbl_cli001' } },
            ]),
            table('tbl_bud001', 'budgets', [
                { id: 'fld_budam', key: 'amount', type: 'number' },
                { id: 'fld_budmo', key: 'month', type: 'date' },
                { id: 'fld_buddp', key: 'dept', type: 'relation', relation: { table: 'tbl_dep001' } },
            ]),
        ],
        measures: [
            { id: 'msr_000101', key: 'budget_total', table: 'budgets', agg: { fn: 'sum', field: 'amount' }, dateField: 'month', grain: 'month' },
            { id: 'msr_000102', key: 'sales_total', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on' },
            { id: 'msr_000103', key: 'sales_at', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_at' },
            { id: 'msr_000104', key: 'over_budget', calc: 'sales_total - budget_total' },
        ],
    };
}

const ROWS = {
    depts: [{ id: 'd_n', name: 'North' }, { id: 'd_s', name: 'South' }],
    clients: [
        { id: 'c_a', name: 'Alpha', region: 'north', dept: 'd_n' },
        { id: 'c_b', name: 'Bravo', region: 'south', dept: 'd_s' },
        { id: 'c_c', name: 'Charlie', region: 'north', dept: 'd_n' },
    ],
    sales: [
        { id: 's1', amount: 100, status: 'paid', sold_on: '2024-02-29', sold_at: '2024-02-29T12:00:00Z', client: 'c_a' },
        { id: 's8', amount: 60, status: 'paid', sold_on: '2024-12-10', client: 'c_b' },
        { id: 's2', amount: 40, status: 'paid', sold_on: '2025-02-28', client: 'c_a' },
        { id: 's3', amount: 300, status: 'paid', sold_on: '2025-04-10', client: 'c_b' },
        { id: 's4', amount: 50, status: 'open', sold_on: '2025-05-15', client: 'c_a' },
        { id: 's5', amount: 70, status: 'paid', sold_on: '2026-01-20', client: 'c_c' },
        // 22:30 UTC on 31 March is 00:30 on 1 April in Amsterdam (summer time).
        { id: 's6', amount: 200, status: 'paid', sold_on: '2026-03-31', sold_at: '2026-03-31T22:30:00Z', client: 'c_b' },
        { id: 's7', amount: 25, status: 'paid', sold_on: '2026-04-05', client: 'c_a' },
    ],
    budgets: [
        { id: 'b1', amount: 500, month: '2026-01-01', dept: 'd_n' },
        { id: 'b2', amount: 400, month: '2026-01-01', dept: 'd_s' },
        { id: 'b3', amount: 300, month: '2026-03-01', dept: 'd_s' },
    ],
};

/** @type {any} */
let world;
before(async () => { world = await openMeasureWorld({ model: pipelineModel(), rows: ROWS }); });
after(async () => { await world.close(); });

const rowsOf = async (query, opts = {}, who = OWNER) => (await world.run({ kind: 'measures', ...query }, who, world.model, opts)).rows;
const refusal = (query, model = world.model, who = OWNER) => {
    try { world.compile(model, { kind: 'measures', ...query }, who, { today: '2026-01-25' }); } catch (err) { return err; }
    return assert.fail('the query compiled');
};
const MONTHS_Q1 = { from: '2026-01-01', to: '2026-04-30' };

test('a fiscal year from April: fiscal years and quarters are named by the year they start in', async () => {
    assert.deepEqual(await rowsOf({ measures: ['sales_total'], by: [{ date: 'sold_on', level: 'fiscalYear', as: 'fy' }] }), [
        { fy: 'FY2023', sales_total: 100 }, { fy: 'FY2024', sales_total: 100 }, { fy: 'FY2025', sales_total: 620 }, { fy: 'FY2026', sales_total: 25 },
    ]);
    const quarters = await rowsOf({ measures: ['sales_total'], by: [{ date: 'sold_on', level: 'fiscalQuarter', as: 'fq' }], range: 'thisFiscalYear' }, { today: '2026-01-25' });
    assert.deepEqual(quarters, [
        { fq: 'FY2025-Q1', sales_total: 350 }, { fq: 'FY2025-Q2', sales_total: 0 }, { fq: 'FY2025-Q3', sales_total: 0 }, { fq: 'FY2025-Q4', sales_total: 270 },
    ]);
});

test('year-to-date against the year before: with toDate the same days, without it the whole year', async () => {
    const ytd = { accumulate: 'ytd', toDate: true };
    const rows = await rowsOf({
        measures: [
            { measure: 'sales_total', variant: ytd, as: 'ytd' },
            { measure: 'sales_total', variant: { ...ytd, compare: 'previousYear' }, as: 'ytd_py' },
            { measure: 'sales_total', variant: { ...ytd, compare: 'previousYear', as: 'changePct' }, as: 'ytd_pct' },
            { measure: 'sales_total', variant: { accumulate: 'ytd', compare: 'previousYear' }, as: 'full_py' },
        ],
        range: 'thisFiscalYear',
    }, { today: '2026-01-25' });
    assert.deepEqual(rows, [{ ytd: 420, ytd_py: 60, ytd_pct: 6, full_py: 100 }]);
});

test('an empty month in the range is a row with 0', async () => {
    assert.deepEqual(await rowsOf({ measures: ['sales_total'], by: [{ date: 'sold_on', level: 'month', as: 'month' }], range: MONTHS_Q1 }), [
        { month: '2026-01', sales_total: 70 }, { month: '2026-02', sales_total: 0 }, { month: '2026-03', sales_total: 200 }, { month: '2026-04', sales_total: 25 },
    ]);
});

test('a leap day: February against the February before counts the 29th; summer time: a day is a day in the app\'s zone', async () => {
    const feb = await rowsOf({
        measures: ['sales_total', { measure: 'sales_total', variant: { compare: 'previousYear' }, as: 'py' }],
        by: [{ date: 'sold_on', level: 'month', as: 'month' }], range: { from: '2025-02-01', to: '2025-02-28' },
    });
    assert.deepEqual(feb, [{ month: '2025-02', sales_total: 40, py: 100 }]);
    const spring = { measures: ['sales_at'], by: [{ date: 'sold_at', level: 'month', as: 'month' }], range: { from: '2026-03-01', to: '2026-04-30' } };
    assert.deepEqual(await rowsOf(spring), [{ month: '2026-03', sales_at: 200 }, { month: '2026-04', sales_at: 0 }]);
    await world.engine.exec("SET TIME ZONE 'Europe/Amsterdam'");
    try {
        assert.deepEqual(await rowsOf(spring), [{ month: '2026-03', sales_at: 0 }, { month: '2026-04', sales_at: 200 }]);
    } finally { await world.engine.exec("SET TIME ZONE 'UTC'"); }
});

test('rolling twelve months: each month with the eleven before it', async () => {
    const rows = await rowsOf({
        measures: [{ measure: 'sales_total', variant: { accumulate: { rolling: { n: 12, level: 'month' } } }, as: 'r12' }],
        by: [{ date: 'sold_on', level: 'month', as: 'month' }], range: MONTHS_Q1,
    });
    assert.deepEqual(rows, [{ month: '2026-01', r12: 460 }, { month: '2026-02', r12: 420 }, { month: '2026-03', r12: 620 }, { month: '2026-04', r12: 345 }]);
});

test('a stat against the previous period: this month against the month before, as a fraction the tile shows as a percentage', async () => {
    const delta = { measure: 'sales_total', variant: { compare: 'previousPeriod', as: 'changePct' } };
    const { rows, compiled } = await world.run({ kind: 'measures', measures: ['sales_total', delta], range: 'thisMonth' }, OWNER, world.model, { today: '2026-04-20' });
    const pct = compiled.columns.find((c) => c.show === 'changePct');
    assert.ok(pct, 'the change is a column shown as a change in percent');
    assert.deepEqual(rows, [{ sales_total: 25, [pct.key]: -0.875 }]);
});

test('budget per month and department against sales per day and client: per department it answers, per client it refuses', async () => {
    const rows = await rowsOf({
        measures: ['budget_total', 'sales_total', 'over_budget'],
        by: [{ date: 'sold_on', level: 'month', as: 'month' }, { path: 'dept' }], range: { from: '2026-01-01', to: '2026-03-31' },
    });
    assert.deepEqual(rows, [
        { month: '2026-01', dept: 'd_n', budget_total: 500, sales_total: 70, over_budget: -430 },
        { month: '2026-01', dept: 'd_s', budget_total: 400, sales_total: 0, over_budget: -400 },
        { month: '2026-02', dept: 'd_n', budget_total: 0, sales_total: 0, over_budget: 0 },
        { month: '2026-02', dept: 'd_s', budget_total: 0, sales_total: 0, over_budget: 0 },
        { month: '2026-03', dept: 'd_n', budget_total: 0, sales_total: 0, over_budget: 0 },
        { month: '2026-03', dept: 'd_s', budget_total: 300, sales_total: 200, over_budget: -100 },
    ]);
    const err = refusal({ measures: ['budget_total', 'sales_total'], by: [{ date: 'sold_on', level: 'month' }, { path: 'client' }] });
    assert.match(err.message, /"budgets" has no client; split by a date such as month/);
    assert.match(refusal({ measures: ['budget_total'], by: [{ date: 'month', level: 'day' }] }).message, /kept per month/);
});

test('a share with a filter, and with ignore: the whole leaves the ignored filter out', async () => {
    const rows = await rowsOf({
        measures: [
            'sales_total',
            { measure: 'sales_total', share: 'total', as: 'share' },
            { measure: 'sales_total', share: 'total', ignore: ['client.region'], as: 'of_regions' },
            { measure: 'sales_total', share: 'all', as: 'of_all' },
        ],
        by: [{ path: 'client.name', as: 'client' }],
        filters: [{ path: 'client.region', op: 'eq', value: 'north' }, { field: 'status', op: 'eq', value: 'paid' }],
    });
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    assert.deepEqual(rows.map((r) => [r.client, r.sales_total]), [['Alpha', 165], ['Charlie', 70]]);
    assert.ok(near(rows[0].share, 165 / 235) && near(rows[1].share, 70 / 235));
    assert.ok(near(rows[0].of_regions, 165 / 795) && near(rows[1].of_regions, 70 / 795));
    assert.ok(near(rows[0].of_all, 165 / 845));
});

test('top N: the first n groups, the rest folded into one row', async () => {
    const rows = await rowsOf({ measures: ['sales_total'], by: [{ path: 'client.name', as: 'client' }], topN: { n: 1, by: 'sales_total', others: true } });
    assert.deepEqual(rows, [{ client: 'Bravo', sales_total: 560, _others: false }, { client: null, sales_total: 285, _others: true }]);
    const top2 = await rowsOf({ measures: ['sales_total'], by: [{ path: 'client.name', as: 'client' }], topN: { n: 2, by: 'sales_total' }, sort: [{ by: 'sales_total', dir: 'desc' }] });
    assert.deepEqual(top2, [{ client: 'Bravo', sales_total: 560 }, { client: 'Alpha', sales_total: 215 }]);
});

test('refusals: a variant without a calendar or a date, a hidden measure\'s variant, a share of all over dates', () => {
    const variant = { measure: 'sales_total', variant: { compare: 'previousYear' } };
    const { calendar, ...noCalendar } = pipelineModel();
    assert.ok(calendar);
    assert.match(refusal({ measures: [variant], by: [{ date: 'sold_on', level: 'month' }] }, noCalendar).message, /calendar/);
    assert.match(refusal({ measures: [variant] }).message, /split the query by a date or give it a range/);
    assert.equal(refusal({ measures: [variant], range: 'thisYear' }, world.model, MEMBER).code, 'unknown_measure');
    assert.match(refusal({ measures: [{ measure: 'sales_total', share: 'all' }], range: 'thisYear' }).message, /"all" and ignore/);
    assert.match(refusal({ measures: [{ measure: 'sales_total', variant: { as: 'change' } }] }).message, /give variant.compare too/);
    assert.match(refusal({ measures: ['sales_total'], by: [{ date: 'sold_on', level: 'fiscalYear' }] }, noCalendar).message, /fiscal level/);
});

test('weeks from Sunday: a Sunday sale lands in the week that starts that Sunday', async () => {
    const sunday = { ...world.model, calendar: { ...world.model.calendar, weekStart: 'sunday' } };
    const weeks = { measures: ['sales_total'], by: [{ date: 'sold_on', level: 'week', as: 'week' }], range: { from: '2026-03-29', to: '2026-04-11' } };
    // 2026-04-05 is a Sunday: from Monday it closes ISO week 14, from Sunday it opens the week named after Monday 6 April.
    assert.deepEqual(await rowsOf(weeks), [{ week: '2026-W13', sales_total: 0 }, { week: '2026-W14', sales_total: 225 }, { week: '2026-W15', sales_total: 0 }]);
    await world.buildCalendar(sunday);
    try {
        const run = async (q, today) => (await world.run({ kind: 'measures', ...q }, OWNER, sunday, { today })).rows;
        assert.deepEqual(await run(weeks), [{ week: '2026-W14', sales_total: 200 }, { week: '2026-W15', sales_total: 25 }]);
        assert.deepEqual(await run({ measures: ['sales_total'], range: 'thisWeek' }, '2026-04-05'), [{ sales_total: 25 }]);
        assert.deepEqual(await run({ measures: ['sales_total'], range: 'lastWeek' }, '2026-04-05'), [{ sales_total: 200 }]);
        const { periodStartSql, periodEndSql } = await import('./calendarTable.mts');
        const sat = "DATE '2026-04-04'";
        const { rows } = await world.engine.query(`SELECT ${periodStartSql(sat, 'week', sunday.calendar)}::text AS s, ${periodEndSql(sat, 'week', sunday.calendar)}::text AS e`, []);
        assert.deepEqual(rows, [{ s: '2026-03-29', e: '2026-04-04' }], 'a rolling or compared week starts on the Sunday too');
    } finally { await world.buildCalendar(); }
});

/** Every table read by a clerk who reads only the rows they made. */
function ownRowsModel() {
    const model = pipelineModel();
    model.roles.push({ key: 'clerk', name: 'Clerk' });
    for (const t of model.tables) t.access.roles.clerk = { read: 'own' };
    return model;
}

/** Rows another person made: in a fact, a joined table, a previous year, the whole of a share and the "others" of a top N. */
const FOREIGN = {
    clients: [{ id: 'c_x', name: 'Xray', region: 'north', dept: 'd_n', created_by: 'u7' }],
    sales: [
        { id: 'f1', amount: 1000, status: 'paid', sold_on: '2024-02-10', client: 'c_a', created_by: 'u7' },
        { id: 'f2', amount: 2000, status: 'paid', sold_on: '2026-01-15', client: 'c_x', created_by: 'u7' },
        { id: 'f3', amount: 5000, status: 'paid', sold_on: '2025-06-01', client: 'c_b', created_by: 'u7' },
    ],
    budgets: [{ id: 'fb', amount: 9000, month: '2026-01-01', dept: 'd_n', created_by: 'u7' }],
};

test('row access on every scan: rows of other owners count in no fact, window, share whole or "others"', async () => {
    const model = ownRowsModel();
    const clerk = { role: 'clerk', viewer: { id: 'u1' } };
    const queries = [
        { measures: ['budget_total', 'sales_total', 'over_budget'], by: [{ date: 'sold_on', level: 'month', as: 'month' }, { path: 'dept' }], range: { from: '2026-01-01', to: '2026-03-31' } },
        { measures: ['sales_total', { measure: 'sales_total', variant: { compare: 'previousYear' }, as: 'py' }], by: [{ date: 'sold_on', level: 'month', as: 'month' }], range: { from: '2025-02-01', to: '2025-02-28' } },
        { measures: ['sales_total', { measure: 'sales_total', share: 'all', as: 'of_all' }], by: [{ path: 'client.name', as: 'client' }], filters: [{ path: 'client.region', op: 'eq', value: 'north' }] },
        { measures: ['sales_total'], by: [{ path: 'client.name', as: 'client' }], topN: { n: 1, by: 'sales_total', others: true } },
    ];
    const answers = async (who) => Promise.all(queries.map(async (q) => (await world.run({ kind: 'measures', ...q }, who, model)).rows));
    const own = await answers(OWNER);
    await world.insert(FOREIGN);
    try {
        const all = await answers(OWNER);
        queries.forEach((q, i) => assert.notDeepEqual(all[i], own[i], `the other person's rows reach query ${i} for the owner`));
        assert.deepEqual(await answers(clerk), own);
    } finally {
        for (const table of Object.keys(FOREIGN)) await world.engine.exec(`DELETE FROM "${table}" WHERE "created_by" = 'u7'`);
    }
});
