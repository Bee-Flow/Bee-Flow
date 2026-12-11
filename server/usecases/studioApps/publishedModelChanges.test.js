'use strict';
/**
 * The data model changes a publication takes live (publishedModelChanges.mts): who made each one,
 * read from the saves since the publication, and one audit line per change once the publication
 * is done.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/studioApps/publishedModelChanges.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { partAuthors, auditModelChangesOnPublish } = require('./publishedModelChanges.mts');

const measure = (fn) => ({ measures: [{ id: 'msr_1', key: 'revenue', table: 'orders', agg: { fn, field: 'amount' } }], tables: [] });

test('everyone whose save changed an object since the publication is named, not only who saved it last', () => {
    const versions = [
        { model: measure('avg'), createdBy: 'u-bram' },
        { model: measure('avg'), createdBy: 'u-olga' },
        { model: measure('max'), createdBy: 'u-olga' },
    ];
    assert.deepEqual(partAuthors(measure('sum'), versions), { 'model:measure:msr_1': ['u-bram', 'u-olga'] });
    assert.deepEqual(partAuthors(measure('sum'), []), {});
});

function fakeDeps(audits) {
    return {
        lastPublication: async () => ({ dataModel: measure('sum'), createdAt: '2026-12-01T00:00:00.000Z' }),
        currentModel: async () => measure('avg'),
        versionsSince: async () => [{ model: measure('avg'), createdBy: 'u-bram' }],
        audit: async (action, app, actorId, details) => { audits.push({ action, appId: app.id, actorId, details }); },
    };
}

test('a publication that goes on writes one audit line per data model change after it, with who made it', async () => {
    const audits = [];
    const order = [];
    const app = { id: 'app1', userId: 'u-olga', publishedDefinition: { screens: [] } };
    const out = await auditModelChangesOnPublish({ ok: true, after: async () => { order.push('published'); } }, app, 'u-olga', fakeDeps(audits));
    assert.equal(audits.length, 0, 'nothing before the publication');
    await out.after();
    order.push(...audits.map((a) => a.action));
    assert.deepEqual(order, ['published', 'studio_app_model_change_published']);
    assert.deepEqual(audits[0].details, { area: 'measure', part: 'model:measure:msr_1', change: 'changed', text: 'Changed: the measure “revenue”', by: ['u-bram'] });
});

test('a refused check, or a first publication, writes no audit line', async () => {
    const audits = [];
    const refused = { ok: false, status: 409 };
    assert.equal(await auditModelChangesOnPublish(refused, { id: 'a', userId: 'u' }, 'u', fakeDeps(audits)), refused);
    const first = { ok: true, after: async () => {} };
    const out = await auditModelChangesOnPublish(first, { id: 'a', userId: 'u', publishedDefinition: null }, 'u', fakeDeps(audits));
    await out.after();
    assert.deepEqual(audits, []);
});
