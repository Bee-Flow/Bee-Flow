'use strict';

/**
 * A measure by month over a million rows answers within a second. Seeding the rows takes several
 * seconds, so this runs when MEASURE_SCALE_TEST=1 is set (measured on PGlite, which is slower
 * than a Postgres server: about 0.8 s for revenue and margin by month).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, OWNER } = require('../../../testUtils/measureWorld.testkit');

test('revenue and margin by month over 1,000,000 rows within a second', { skip: process.env.MEASURE_SCALE_TEST !== '1' && 'set MEASURE_SCALE_TEST=1' }, async () => {
    const world = await openMeasureWorld();
    try {
        await world.engine.exec(`INSERT INTO "orders" (id, created_by, org_id, amount, cost, status, ordered_on, customer)
            SELECT 'o' || g, 'u1', 'o1', g % 100, g % 7, CASE WHEN g % 3 = 0 THEN 'paid' ELSE 'open' END,
                   DATE '2024-01-01' + (g % 730), CASE WHEN g % 2 = 0 THEN 'cus_a' ELSE 'cus_b' END
            FROM generate_series(1, 1000000) g`);
        await world.engine.exec('ANALYZE');
        const query = { measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] };
        let best = Infinity;
        for (let i = 0; i < 3; i += 1) {
            const started = performance.now();
            const { rows } = await world.run(query, OWNER);
            best = Math.min(best, performance.now() - started);
            assert.equal(rows.length, 26);
        }
        assert.ok(best < 1000, `best of three: ${Math.round(best)} ms`);
    } finally { await world.close(); }
});
