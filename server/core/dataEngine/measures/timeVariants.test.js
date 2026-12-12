'use strict';

/**
 * Time variants as switches on a measure (PGlite): each switch is a figure read as
 * { measure, time } through the measure compiler and the app's one calendar. A figure gives the
 * same numbers as the saved dataset an earlier version made for that variant by hand, month to
 * date and year to date count in the calendar's time zone from its year start, and the answer's
 * column carries the switch so a chart can name it.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, OWNER } = require('../../../testUtils/measureWorld.testkit');

const READ_ALL = { read: 'all', create: true, update: 'all', delete: 'all' };

function model() {
    return {
        modelVersion: 2,
        roles: [{ key: 'manager', name: 'Manager' }],
        calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4, firstYear: 2023, lastYear: 2027 },
        tables: [{
            id: 'tbl_sal001', key: 'sales', name: 'Sales', access: { default: 'none', roles: { manager: READ_ALL } },
            fields: [
                { id: 'fld_salam', key: 'amount', type: 'number' },
                { id: 'fld_salon', key: 'sold_on', type: 'date' },
                { id: 'fld_salat', key: 'sold_at', type: 'datetime' },
            ],
        }],
        measures: [
            { id: 'msr_000201', key: 'sales_total', name: 'Sales', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on', variants: ['lastYear', 'yearToDate'] },
            { id: 'msr_000202', key: 'sales_at', name: 'Sales by moment', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_at' },
        ],
    };
}

const ROWS = {
    sales: [
        { id: 's1', amount: 100, sold_on: '2025-01-15', sold_at: '2025-01-15T10:00:00Z' },
        { id: 's2', amount: 300, sold_on: '2025-04-10', sold_at: '2025-04-10T10:00:00Z' },
        { id: 's3', amount: 40, sold_on: '2025-11-03', sold_at: '2025-11-03T10:00:00Z' },
        { id: 's4', amount: 70, sold_on: '2026-01-20', sold_at: '2026-01-20T10:00:00Z' },
        // 22:30 UTC on 31 March is 00:30 on 1 April in Amsterdam (summer time): April, and a new fiscal year.
        { id: 's5', amount: 200, sold_on: '2026-04-01', sold_at: '2026-03-31T22:30:00Z' },
        { id: 's6', amount: 25, sold_on: '2026-04-05', sold_at: '2026-04-05T10:00:00Z' },
    ],
};

/** @type {any} */
let world;
/** @type {any} */
let lib;
before(async () => {
    world = await openMeasureWorld({ model: model(), rows: ROWS });
    lib = {
        ...(await import('./timeVariants.mts')),
        ...(await import('../../../appStudio/measureDataset.mts')),
    };
});
after(async () => { await world.close(); });

const MONTHLY = [{ date: 'sold_on', level: 'month', as: 'month' }];

/** The descriptor the hand-made variant form of earlier versions saved for a switch. */
const OLD_VARIANTS = {
    lastYear: { compare: 'previousYear' },
    monthToDate: { accumulate: 'mtd' },
    yearToDate: { accumulate: 'ytd' },
    changeLastYearPct: { compare: 'previousYear', as: 'changePct' },
    last12Months: { accumulate: { rolling: { n: 12, level: 'month' } } },
};

test('every figure gives the numbers of the saved dataset an earlier version made for that variant', async () => {
    for (const [time, variant] of Object.entries(OLD_VARIANTS)) {
        const descriptor = { kind: 'measures', measures: [{ measure: 'sales_total', variant }], by: [{ date: 'sold_on', level: 'month' }] };
        const old = (await world.run(lib.measureDatasetQuery(descriptor), OWNER, world.model, { today: '2026-04-20' })).rows;
        const now = (await world.run({ kind: 'measures', measures: [{ measure: 'sales_total', time }], by: [{ date: 'sold_on', level: 'month' }] }, OWNER, world.model, { today: '2026-04-20' })).rows;
        const oldColumn = Object.keys(old[0]).find((k) => k !== 'sold_on_month');
        assert.ok(old.length > 3, `${time}: months to compare`);
        assert.deepEqual(now.map((r) => [r.sold_on_month, r[lib.figureKey('sales_total', time)]]), old.map((r) => [r.sold_on_month, r[oldColumn]]), time);
        assert.equal(lib.timeVariantOfEntry(descriptor.measures[0]), time, `${time}: the old entry is read as the switch`);
    }
});

test('month to date and year to date count in the calendar\'s time zone, from its year start', async () => {
    const query = {
        kind: 'measures',
        measures: ['sales_at', { measure: 'sales_at', time: 'monthToDate' }, { measure: 'sales_at', time: 'yearToDate' }],
        by: [{ date: 'sold_at', level: 'month', as: 'month' }],
        range: { from: '2026-02-01', to: '2026-04-30' },
    };
    // The app's transaction runs in the calendar's zone (stores/lib/appTimeZone.mts).
    await world.engine.exec("SET TIME ZONE 'Europe/Amsterdam'");
    try {
        assert.deepEqual((await world.run(query, OWNER, world.model, { today: '2026-04-20' })).rows, [
            // The fiscal year began on 1 April 2025: 300 + 40 + 70.
            { month: '2026-02', sales_at: 0, sales_at_mtd: 0, sales_at_ytd: 410 },
            { month: '2026-03', sales_at: 0, sales_at_mtd: 0, sales_at_ytd: 410 },
            // 00:30 on 1 April in Amsterdam is April, and the first day of the next fiscal year.
            { month: '2026-04', sales_at: 225, sales_at_mtd: 225, sales_at_ytd: 225 },
        ]);
    } finally { await world.engine.exec("SET TIME ZONE 'UTC'"); }
    // A year from January counts March and April in one year.
    const january = { ...world.model, calendar: { ...world.model.calendar, fiscalYearStartMonth: 1 } };
    await world.buildCalendar(january);
    try {
        const rows = (await world.run(query, OWNER, january, { today: '2026-04-20' })).rows;
        assert.deepEqual(rows.map((r) => r.sales_at_ytd), [70, 270, 295]);
    } finally { await world.buildCalendar(world.model); }
});

test('the answer names each figure\'s column after its measure and switch, and carries the switch', async () => {
    const { compiled, rows } = await world.run({ kind: 'measures', measures: [{ measure: 'sales_total', time: 'lastYear' }, { measure: 'sales_total', time: 'changeLastYearPct' }], by: MONTHLY, range: { from: '2026-01-01', to: '2026-01-31' } }, OWNER);
    const figures = compiled.columns.filter((c) => c.kind === 'measure');
    assert.deepEqual(figures.map((c) => [c.key, c.measure, c.time]), [
        ['sales_total_last_year', 'sales_total', 'lastYear'],
        ['sales_total_vs_last_year_pct', 'sales_total', 'changeLastYearPct'],
    ]);
    assert.equal(figures[1].show, 'changePct');
    assert.deepEqual(rows, [{ month: '2026-01', sales_total_last_year: 100, sales_total_vs_last_year_pct: -0.3 }]);
});

test('a time entry names a switch and goes alone', () => {
    assert.throws(() => world.compile(world.model, { kind: 'measures', measures: [{ measure: 'sales_total', time: 'nextYear' }], by: MONTHLY }, OWNER), /time is one of/);
    assert.throws(() => world.compile(world.model, { kind: 'measures', measures: [{ measure: 'sales_total', time: 'lastYear', share: 'total' }], by: MONTHLY }, OWNER), /goes alone/);
});

test('the figures of a model: its own switches, and a version follows the measure it is a version of', () => {
    const m = model();
    m.measures.push({ id: 'msr_000203', key: 'paid_sales', name: 'Sales, paid', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on', versionOf: 'sales_total' });
    assert.deepEqual(lib.figuresOf(m).map((f) => [f.key, f.name]), [
        ['sales_total_last_year', 'Sales, last year'],
        ['sales_total_ytd', 'Sales, year to date'],
        ['paid_sales_last_year', 'Sales, paid, last year'],
        ['paid_sales_ytd', 'Sales, paid, year to date'],
    ]);
    assert.deepEqual(lib.variantsOfMeasure(m, 'sales_at'), []);
});

/** The months of `range` as [month, last year, change against last year], read on `today`. */
async function lastYearOf(w, today, range, level = 'month') {
    const rows = (await w.run({ kind: 'measures', measures: [{ measure: 'sales_total', time: 'lastYear' }, { measure: 'sales_total', time: 'changeLastYearPct' }, 'sales_total'], by: [{ date: 'sold_on', level, as: 'month' }], range }, OWNER, w.model, { today })).rows;
    return rows.map((r) => [r.month, r.sales_total_last_year, r.sales_total_vs_last_year_pct, r.sales_total]);
}

test('last year of the running period covers the same days a year earlier; a complete period is whole', async () => {
    const day = (id, amount, sold_on) => ({ id, amount, sold_on, sold_at: `${sold_on}T10:00:00Z` });
    const rows = { sales: [
        day('a1', 4, '2024-12-05'), day('a2', 6, '2024-12-31'), day('a3', 11, '2024-02-29'),
        day('b1', 10, '2025-12-05'), day('b2', 20, '2025-12-12'), day('b3', 500, '2025-12-20'),
        day('b4', 9, '2025-02-10'), day('c1', 40, '2026-12-03'), day('c2', 60, '2026-12-10'),
        day('d1', 5, '2023-02-28'), day('d2', 900, '2023-03-01'), day('d3', 8, '2024-02-10'),
    ] };
    const w = await openMeasureWorld({ model: model(), rows });
    try {
        // The running month counts a year earlier up to the same day: 10 + 20, not the 500 after the 12th.
        assert.deepEqual(await lastYearOf(w, '2026-12-12', { from: '2026-12-01', to: '2026-12-31' }), [['2026-12', 30, 100 / 30 - 1, 100]]);
        // A complete month compares with the whole month a year earlier.
        assert.deepEqual((await lastYearOf(w, '2026-12-12', { from: '2025-12-01', to: '2025-12-31' }))[0].slice(0, 2), ['2025-12', 10]);
        // A complete February after a leap year still sees the 29th (11) next to the 10th (8).
        assert.deepEqual((await lastYearOf(w, '2026-12-12', { from: '2025-02-01', to: '2025-02-28' }))[0].slice(0, 2), ['2025-02', 19]);
        // On 29 February the running year covers up to the 28th a year earlier, not the 900 of 1 March.
        assert.deepEqual((await lastYearOf(w, '2024-02-29', { from: '2024-01-01', to: '2024-12-31' }, 'year'))[0].slice(0, 2), ['2024', 5]);
    } finally { await w.close(); }
});
