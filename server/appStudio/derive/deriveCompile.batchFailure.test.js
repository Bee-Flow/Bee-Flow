/**
 * A rule that could not run for a WHOLE batch (the sandbox refused the batch or had no slot, the
 * linked table refused the rows it should make) is not the same as a rule that gave nothing for a
 * row: its targets keep what the row came in with, so a backfill or a keyed import never writes
 * empty over values that are stored. The run says which rules failed that way, a backfill stops
 * as failed on it, a link that WAS found keeps its id, and a sandbox open that failed is tried
 * again on the next batch.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveCompile.batchFailure.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileDerive } = require('./deriveCompile.mts');
const { deriveCode } = require('./deriveCodeSession.mts');
const { linkResolver } = require('./deriveLinks.mts');
const { startBackfill } = require('./deriveBackfill.mts');

const FIELDS = [
    { key: 'description', type: 'text' },
    { key: 'supplier', type: 'text' },
    { key: 'brand', type: 'text' },
    { key: 'category', type: 'text' },
    { key: 'supplier_ref', type: 'relation', relation: { table: 'tbl_sup00001' } },
];
const TABLE = { id: 'tbl_prc00001', key: 'prices', fields: FIELDS };
const CODE = { id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'function derive(row) { return { brand: "x" }; }' };
const LINK = { id: 'dr_link0001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: 'tbl_sup00001', matchField: 'name' };
const CATEGORY = { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', cases: [{ value: 'bike', patterns: ['BIKE'] }] };

test('code: a batch the sandbox refuses keeps the stored values of its targets, counts every row and names the rule', async () => {
    const derive = compileDerive(TABLE, { rules: [CATEGORY, CODE] });
    const rows = [{ description: 'BIKE', brand: 'Stored' }, { description: 'BELL' }];
    const out = await derive.run(rows, { code: async () => { throw new Error('Code steps are busy on this server right now.'); } }, { explain: true });
    assert.equal(out.rows[0].brand, 'Stored', 'a stored value is not emptied');
    assert.equal(Object.hasOwn(out.rows[1], 'brand'), false, 'a row that brought no value leaves the field out, so an upsert leaves it alone');
    assert.equal(out.rows[0].category, 'bike', 'the other rules still run');
    assert.equal(out.errors, 2);
    assert.match(out.rowErrors[0][0], /^dr_code0001: the code could not run/);
    assert.deepEqual(out.failedRules, ['dr_code0001']);
});

test('code: a failure of one row is still that row\'s, and the run names no failed rule', async () => {
    const derive = compileDerive(TABLE, { rules: [CODE] });
    const out = await derive.run([{ description: 'a', brand: 'Stored' }], { code: async () => [{ __error: 'TypeError: x' }] });
    assert.equal(out.rows[0].brand, null);
    assert.deepEqual(out.failedRules, []);
});

test('link: when the lookup or the create throws, the values it found keep their id and the rest keep what they had', async () => {
    const derive = compileDerive(TABLE, { rules: [LINK] });
    const rows = [{ supplier: 'North', supplier_ref: 'old-n' }, { supplier: 'New', supplier_ref: 'old-x' }, { supplier: 'New' }];
    const io = { link: async () => { throw Object.assign(new Error('too many rows'), { found: new Map([['North', 'id-north']]) }); } };
    const out = await derive.run(rows, io);
    assert.deepEqual(out.rows.map((r) => r.supplier_ref), ['id-north', 'old-x', undefined]);
    assert.equal(Object.hasOwn(out.rows[2], 'supplier_ref'), false);
    assert.equal(out.errors, 2);
    assert.deepEqual(out.failedRules, ['dr_link0001']);
});

test('linkResolver: a create that fails still hands over the rows it found', async () => {
    const model = { tables: [TABLE, { id: 'tbl_sup00001', key: 'suppliers', fields: [{ key: 'name', type: 'text' }] }] };
    const resolver = linkResolver({ app: { id: 'a', userId: 'u' }, model }, {
        deps: {
            compileKeyIndex: () => ({ sql: 'x', params: [] }),
            query: async () => [{ id: 'id-north', k: 'North' }],
            writeRecordBatch: async () => { throw new Error('the table is full'); },
        },
    });
    const err = await resolver.resolve(LINK, ['North', 'New']).then(() => null, (e) => e);
    assert.ok(err, 'the create failure is not swallowed');
    assert.ok(err.found instanceof Map);
    assert.deepEqual([...err.found], [['North', 'id-north']]);
});

test('deriveCode: an open that failed is tried again on the next batch', async () => {
    let opens = 0;
    const session = { run: async (inputs) => inputs.rows.map(() => ({ brand: 'ok' })), close: () => {} };
    const code = deriveCode([CODE], { open: async () => { opens += 1; if (opens === 1) throw new Error('Code steps are busy'); return session; } });
    try {
        await assert.rejects(() => code.run(CODE, [{ description: 'a' }]), /busy/);
        assert.deepEqual(await code.run(CODE, [{ description: 'a' }]), [{ brand: 'ok' }]);
        assert.equal(opens, 2);
    } finally { code.close(); }
});

/** A fake table of stored rows, read through deriveRows' query. */
function fakeStore(stored) {
    return async (_o, _a, sql, params) => {
        if (sql.startsWith('SELECT COUNT(*)')) return [{ n: stored.length }];
        const after = params[0];
        return stored.filter((r) => after === undefined || r.id > after).slice(0, 1000);
    };
}

test('backfill: a page whose code rule could not run writes nothing over the stored values and the job fails', async () => {
    const table = { ...TABLE, derive: [CODE] };
    const stored = [{ id: 'r1', description: 'a', brand: 'Stored 1' }, { id: 'r2', description: 'b', brand: 'Stored 2' }];
    const written = [];
    const outcome = [];
    const jobs = {
        start: async () => 'job-1',
        beat: async () => true,
        finish: async (_id, status) => { outcome.push(status); },
        latest: async () => null,
    };
    const started = await startBackfill({ app: { id: 'a', userId: 'u', organizationId: 'o' }, model: { tables: [table] }, table }, {
        jobs, query: fakeStore(stored), dialect: () => 'sqlite', bumpVersion: async () => {},
        batch: async (_o, _a, statements) => { written.push(...statements); return statements.map(() => ({ changes: 1 })); },
        session: { openCode: async () => { throw new Error('Code steps are busy on this server right now.'); } },
    });
    await started.finished;
    assert.deepEqual(written, [], 'no stored value is overwritten');
    assert.deepEqual(outcome, ['failed']);
});
