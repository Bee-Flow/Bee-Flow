'use strict';

// Registered by studioAppData.test.js so both the preview route and the saved action run
// against the same SQLite store, with the production access filter and query compiler.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { baseModel } = require('../testUtils/studioAppDataHarness');

module.exports = function analysisCases({ dispatch, ORG, OWNER, makeApp, membership, seedRow, dbCalls }) {
    const analysisOptions = { kind: 'detect_anomalies', valueField: 'amount', labelField: 'title' };
    const preview = (app, user, extra = {}) => dispatch({
        method: 'POST', url: `/${app.id}/data/analysis`, user, orgIds: [ORG],
        body: { tableId: 'tbl_tasks0', analysis: analysisOptions, ...extra },
    });

    test('analysis preview and a saved click use the same viewer, mapped columns and filters', async () => {
        const app = makeApp();
        membership.set(`${app.id}:alice`, 'member');
        for (let i = 0; i < 6; i++) seedRow({ id: 'rec_a' + i, by: 'alice', title: 'Row ' + i, amount: i === 5 ? 500 : 10 });
        seedRow({ id: 'rec_away', by: 'alice', region: 'US', title: 'Other region', amount: 600 });
        seedRow({ id: 'rec_else', by: 'bob', title: 'Other user', amount: 700 });
        const where = { field: 'region', value: 'EU' };
        const result = await preview(app, 'alice', { where });
        assert.equal(result.statusCode, 200, JSON.stringify(result.body));
        assert.equal(result.body.checked, 6);
        assert.deepEqual(result.body.rows.map((r) => r.label), ['Row 5']);
        const step = {
            ...analysisOptions, source: { kind: 'records', tableId: 'tasks', filter: [
                { field: 'region', op: 'eq', value: { kind: 'formula', expr: 'value.region' }, required: true },
            ] },
        };
        const run = (value) => require('../appStudio/actionExecutor').executeDataStep(app, baseModel(), step, { role: 'member', viewerId: 'alice', value });
        const click = await run({ region: 'EU', viewerId: OWNER });
        assert.ok(click.ok, click.error);
        assert.deepEqual(click.result, result.body);
        assert.equal((await run({})).code, 'analysis_filter');
        assert.equal((await preview(app, OWNER)).body.checked, 8);
    });

    test('analysis rejects forged roles, invisible apps, hidden fields, raw sources and incomplete pages', async () => {
        const model = baseModel();
        model.tables[0].fields[2].access = { read: ['manager'] };
        const app = makeApp({ model });
        membership.set(`${app.id}:alice`, 'member');
        assert.equal((await preview(app, null)).statusCode, 401);
        assert.equal((await preview(makeApp({ published: false }), 'alice')).statusCode, 404);
        assert.equal((await preview(app, 'alice', { role: 'owner' })).statusCode, 400);
        assert.equal((await preview(app, 'alice')).body.code, 'analysis_field');
        const hiddenFilter = await preview(app, 'alice', {
            analysis: { kind: 'detect_anomalies', valueField: 'title' }, where: { field: 'amount', value: 10 },
        });
        assert.ok([403, 422].includes(hiddenFilter.statusCode), String(hiddenFilter.statusCode));
        assert.equal(dbCalls.length, 0);
        model.tables[0].layer = 'raw';
        assert.equal((await preview(app, OWNER)).statusCode, 403);
        delete model.tables[0].layer;
        const limit = process.env.STUDIO_APP_MAX_RESULT_ROWS;
        try {
            process.env.STUDIO_APP_MAX_RESULT_ROWS = '5';
            for (let i = 0; i < 6; i++) seedRow({ id: 'rec_b' + i, by: OWNER });
            assert.equal((await preview(app, OWNER)).body.code, 'analysis_limit');
        } finally {
            if (limit === undefined) delete process.env.STUDIO_APP_MAX_RESULT_ROWS;
            else process.env.STUDIO_APP_MAX_RESULT_ROWS = limit;
        }
    });
};
