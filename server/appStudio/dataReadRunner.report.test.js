/**
 * A report screen's two extra reads travel in a batch like any other read: the values of a
 * dimension filter and the rows behind a number are known kinds (not "Unsupported read kind"),
 * answered per read, and they are refused where a measures read is refused.
 *
 * Run: cd server && NODE_ENV=test STUDIO_APP_ENGINE=sqlite node --require ./testUtils/registerFeatures.js --test appStudio/dataReadRunner.report.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const dataReadRunner = require('./dataReadRunner');

const ctx = { app: { id: 'app-1', userId: 'owner-1' }, ownerScope: 'owner-1', model: { tables: [], measures: [] }, role: 'member', viewer: { id: 'u1', role: 'member' } };

test('both kinds are part of what a batch may carry', () => {
    assert.ok(dataReadRunner.BATCH_READ_KINDS.has('measureValues'));
    assert.ok(dataReadRunner.BATCH_READ_KINDS.has('measureRows'));
});

test('each read answers for itself: a kind it does not know is a 400, the others reach the measure engine, like a measures read does', async () => {
    const results = await dataReadRunner.runBatch(ctx, [
        { id: 'a', kind: 'measureValues', measure: 'revenue', path: 'status' },
        { id: 'b', kind: 'measureRows', measure: 'revenue' },
        { id: 'c', kind: 'measureSql', sql: 'select 1' },
    ]);
    assert.strictEqual(results[2].status, 400);
    assert.strictEqual(results[2].error, 'Unsupported read kind');
    // Without an app database to read the engine from, the measure engine refuses them: the same answer a measures read gets.
    const measures = (await dataReadRunner.runBatch(ctx, [{ id: 'm', kind: 'measures', measures: ['revenue'] }]))[0];
    for (const r of results.slice(0, 2)) {
        assert.notStrictEqual(r.status, 400, 'a known kind is never refused as unsupported');
        assert.deepStrictEqual({ ok: r.ok, status: r.status, error: r.error }, { ok: measures.ok, status: measures.status, error: measures.error });
    }
});
