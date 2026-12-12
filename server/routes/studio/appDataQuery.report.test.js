'use strict';

/**
 * A builder in the designer reads rows as the owner does, but the two reads of a report screen
 * (the values of a filter, the rows behind a number) are a person's view: they run under the
 * builder's own app role and its row rules, and their answers replace the owner's.
 *
 * Run: cd server && NODE_ENV=test STUDIO_APP_ENGINE=sqlite node --require ./testUtils/registerFeatures.js --test routes/studio/appDataQuery.report.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const context = require('./appDataContext');
const dataReadRunner = require('../../appStudio/dataReadRunner');

const asked = [];
context.resolveDataContext = async (_req, _res, opts = {}) => ({ role: opts.asApp ? 'member' : 'owner', app: { id: 'a' }, model: {}, ownerScope: 'o', viewer: {} });
dataReadRunner.runBatch = async (ctx, reads) => reads.map((r) => { asked.push({ kind: r.kind, role: ctx.role }); return { id: r.id, ok: true, data: { role: ctx.role } }; });
const { batchRead } = require('./appDataQuery');

const call = async (buildRole, reads) => {
    asked.length = 0;
    let body = null;
    const res = { locals: { buildRole }, json(b) { body = b; return this; }, status() { return this; } };
    await batchRead({ body: { reads }, params: { id: 'a' }, session: {} }, res);
    return body;
};

test('a builder gets the reads of a report screen under their own app role, the others as before', async () => {
    const out = await call('builder', [{ id: '1', kind: 'measures', measures: ['x'] }, { id: '2', kind: 'measureValues', measure: 'x', path: 'p' }, { id: '3', kind: 'measureRows', measure: 'x' }]);
    assert.deepEqual(out.results.map((r) => r.data.role), ['owner', 'member', 'member']);
    assert.ok(asked.some((a) => a.kind === 'measureRows' && a.role === 'member'), 'the rows were read under the app role');
});

test('everyone else reads as they always did', async () => {
    const out = await call(undefined, [{ id: '2', kind: 'measureValues', measure: 'x', path: 'p' }]);
    assert.deepEqual(out.results.map((r) => r.data.role), ['owner']);
    assert.equal(asked.length, 1, 'no second run for someone who is not a builder');
});
