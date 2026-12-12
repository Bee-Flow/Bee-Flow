'use strict';

/**
 * Loading at scale, measured on the real Postgres app engine (PGlite): a CSV file of 2,000,000
 * rows through the file source, and a paged REST source of 500,000 rows (500 pages of 1,000).
 * Each load must end `done` with every row in the raw table, its time and the process's peak
 * memory are reported as diagnostics. Slow (minutes), so it runs only when asked:
 *
 *   cd server && STUDIO_WH_SCALE_TEST=1 node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/scale.test.js
 *
 * STUDIO_WH_SCALE_CSV_ROWS and STUDIO_WH_SCALE_REST_ROWS change the sizes (for a quicker check).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { fileReader, bulkCells } = require('./fileSource.mts');
const { runLoadJob } = require('./loadRun.mts');
const { useWarehouseApp } = require('./warehouseApp.testkit');

const ON = process.env.STUDIO_WH_SCALE_TEST === '1';
const SKIP = ON ? false : 'set STUDIO_WH_SCALE_TEST=1 to run the scale test (minutes, large memory)';
const CSV_ROWS = Number(process.env.STUDIO_WH_SCALE_CSV_ROWS) || 2_000_000;
const REST_ROWS = Number(process.env.STUDIO_WH_SCALE_REST_ROWS) || 500_000;
const REST_PAGE = 1000;

const wh = useWarehouseApp(test);

/** The CSV text of `n` rows (ext_id, email, amount), built once as one buffer. */
function csvOf(n) {
    const parts = ['ext_id,email,amount\n'];
    for (let i = 0; i < n; i++) parts.push(`k${i},p${i}@example.test,${i % 1000}\n`);
    return Buffer.from(parts.join(''), 'utf8');
}

/** Run `work`, sampling the heap; answers its result, the seconds it took and the peak heap in MiB. */
async function measured(work) {
    let peak = process.memoryUsage().heapUsed;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 250);
    const start = process.hrtime.bigint();
    try {
        const result = await work();
        return { result, seconds: Number(process.hrtime.bigint() - start) / 1e9, peakMiB: Math.round(peak / 1048576) };
    } finally {
        clearInterval(timer);
    }
}

const countRows = async () => Number((await wh.query('SELECT COUNT(*)::int AS n FROM "contacts_raw"'))[0].n);

test(`a CSV file of ${CSV_ROWS} rows loads into a raw table`, { skip: SKIP, timeout: 60 * 60 * 1000 }, async (t) => {
    const BASE = wh.model;
    t.after(() => { wh.model = BASE; });
    wh.model = { ...BASE, connectors: BASE.connectors.map((c) => ({ ...c, kind: 'file' })) };
    await wh.open();
    const buffer = csvOf(CSV_ROWS);
    const read = fileReader(bulkCells(buffer, { attachmentId: 'att', format: 'csv', headerRow: 1, skipRows: 0 }), { headerRow: 1 }, { pageRows: 5000 });
    const m = await measured(() => runLoadJob(wh.job('901'), wh.ctx(), wh.loadDeps(read)));
    assert.equal(m.result.status, 'done', JSON.stringify(m.result));
    assert.equal(m.result.inserted, CSV_ROWS);
    assert.equal(await countRows(), CSV_ROWS);
    t.diagnostic(`csv ${CSV_ROWS} rows (${Math.round(buffer.length / 1048576)} MiB): ${m.seconds.toFixed(1)} s, ${Math.round(CSV_ROWS / m.seconds)} rows/s, peak heap ${m.peakMiB} MiB`);
});

test(`a paged REST source of ${REST_ROWS} rows loads into a raw table`, { skip: SKIP, timeout: 60 * 60 * 1000 }, async (t) => {
    await wh.open();
    const pages = Math.ceil(REST_ROWS / REST_PAGE);
    const m = await measured(() => runLoadJob(wh.job('902'), wh.ctx(), wh.loadDeps(wh.pagedSource(pages, REST_PAGE))));
    assert.equal(m.result.status, 'done', JSON.stringify(m.result));
    assert.equal(await countRows(), pages * REST_PAGE);
    t.diagnostic(`rest ${pages} pages of ${REST_PAGE}: ${m.seconds.toFixed(1)} s, ${Math.round((pages * REST_PAGE) / m.seconds)} rows/s, peak heap ${m.peakMiB} MiB`);
});
