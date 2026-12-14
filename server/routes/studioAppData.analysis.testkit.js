'use strict';

// Registered by studioAppData.test.js so both the preview route and the saved action run
// against the same SQLite store, with the production access filter and query compiler.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { baseModel } = require('../testUtils/studioAppDataHarness');

function studioRpc(userId, appId) {
    const { handleRpc } = require('./mcpStudio');
    return async (level, name, args) => {
        const access = { token: { scopes: { studio: { level } } } };
        const message = name
            ? { method: 'tools/call', params: { name, arguments: { appId, ...args } } }
            : { method: 'tools/list' };
        const { result } = await handleRpc({ id: 1, ...message }, userId, access, { entitled: async () => true });
        if (!name) return result.tools.map((tool) => tool.name);
        if (result.isError) return { error: result.content[0].text };
        return JSON.parse(result.content[0].text);
    };
}

module.exports = function analysisCases({ dispatch, ORG, OWNER, makeApp, membership, seedRow, dbCalls, userRows }) {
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

    function sample() {
        const model = baseModel();
        const app = makeApp({ model });
        app.definition = require('../appStudio/componentSpecs').emptyDefinition('Test');
        app.definitionVersion = 1;
        membership.set(app.id + ':alice', 'member');
        for (let i = 0; i < 6; i++) seedRow({ id: 'rec_c' + i, by: 'alice', title: 'Row ' + i, amount: i === 5 ? 500 : 10 });
        seedRow({ id: 'rec_other', by: 'bob', title: 'Row 6', amount: 10 });
        seedRow({ id: 'rec_west', by: 'alice', region: 'US', title: 'Row 7', amount: 600 });
        const args = { analysis: { kind: 'detect_anomalies', labelField: 'title' }, where: { field: 'region', value: 'EU' } };
        return { app, model, args };
    }

    test('Studio MCP checks the mapping, persists a panel once and runs its saved action with the owner scope', async () => {
        const { app, args } = sample();
        const rpc = studioRpc(OWNER, app.id);
        const names = await rpc('read');
        assert.ok(names.includes('app_preview_analysis'));
        assert.ok(!names.includes('app_add_analysis'));
        assert.ok((await rpc('write')).includes('app_add_analysis'));
        const panel = { ...args, title: 'Review costs' };
        assert.ok((await rpc('read', 'app_add_analysis', panel)).error);
        const report = await rpc('read', 'app_preview_analysis', args);
        assert.ok(!report.error, report.error);
        assert.equal(report.mapping.valueField, 'amount');
        assert.equal(report.summary.checked, 7);
        assert.equal(report.summary.flagged, 1);
        assert.ok(!JSON.stringify(report).includes('Row '));
        assert.equal(app.definitionVersion, 1);
        const added = await rpc('write', 'app_add_analysis', panel);
        assert.ok(added.actionId, JSON.stringify(added));
        assert.equal(app.definitionVersion, 2);
        assert.equal(added.version, 2);
        assert.equal(app.definition.screens[0].sections[0].children[0].onClick, added.actionId);
        const repeat = await rpc('write', 'app_add_analysis', panel);
        assert.equal(repeat.actionId, added.actionId);
        assert.equal(repeat.changed, false);
        const run = await rpc('write', 'app_run_action', { actionId: added.actionId, dryRun: true, expectVersion: 2 });
        assert.ok(run.ok, JSON.stringify(run));
        assert.equal(run.steps[0].result.count, 1);
        assert.equal(run.steps[0].result.checked, report.summary.checked);
        assert.equal(app.definitionVersion, 2);
        app.definition.screens[0].sections[0].children[0].props.label = 'Check';
        const other = await rpc('write', 'app_add_analysis', panel);
        assert.notEqual(other.actionId, added.actionId);
        assert.equal(other.version, 3);
    });

    test('the in-product assistant uses the builder as reader and protects filtered and projected fields', async () => {
        const { app, model, args } = sample();
        const { applyToolCall } = require('../appStudio/builderTools');
        const draft = { def: app.definition, appId: app.id, userId: OWNER, actorId: 'alice', buildRole: 'builder', dataModel: model };
        const run = (overrides = {}) => applyToolCall('app_preview_analysis', args, { ...draft, ...overrides });
        const result = await run();
        assert.ok(!result.error, JSON.stringify(result));
        assert.equal(result.summary.checked, 6);
        assert.equal(result.summary.flagged, 1);
        assert.ok(!JSON.stringify(result).includes('Row '));
        assert.equal((await run({ actorId: null })).code, 'analysis_access');
        model.roleMapping = { default: 'manager', byGroup: { fieldworkers: 'member' } };
        membership.delete(app.id + ':alice');
        userRows.set('alice', { groups: ['fieldworkers'] });
        try {
            assert.equal((await run()).summary.checked, 6);
        } finally {
            userRows.delete('alice');
        }
        const before = dbCalls.length;
        for (const field of ['title', 'region', 'amount']) {
            model.tables[0].subjectFields = [field];
            assert.equal((await run()).code, 'masked_column', field);
        }
        assert.equal(dbCalls.length, before);
    });

    test('MCP validates known outcomes without invented inputs and creates an interactive estimator', async () => {
        const model = baseModel();
        const app = makeApp({ model });
        app.definitionVersion = 1;
        model.tables[0].fields[1].type = 'number';
        for (let i = 0; i < 15; i++) seedRow({ id: 'rec_t' + i, by: OWNER, region: String(i), amount: 10 + i * 3 });
        const rpc = studioRpc(OWNER, app.id);
        const args = { analysis: { kind: 'predict', valueField: 'amount' } };
        const result = await rpc('read', 'app_preview_analysis', args);
        assert.ok(!result.error, result.error);
        assert.equal(result.summary.resultCount, 0);
        assert.equal(result.summary.trainingCount, 15);
        assert.ok(result.summary.mae < result.summary.baselineMae);
        assert.ok(result._hints.some((s) => s.includes('dynamicInput')));
        const added = await rpc('write', 'app_add_analysis', { ...args, title: 'Estimate', dynamicInput: true });
        assert.ok(added.actionId, JSON.stringify(added));
        const scope = { form: { [added.inputs[0].name]: 4 } };
        const run = await rpc('write', 'app_run_action', { actionId: added.actionId, scope, dryRun: true });
        assert.ok(run.ok, JSON.stringify(run));
        assert.ok(Math.abs(run.steps[0].result.rows[0].value - 22) < 0.01);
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
