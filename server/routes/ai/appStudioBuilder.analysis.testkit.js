'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

// Exercise the real builder stream and app draft with the route suite's scripted model and data store.
module.exports = function analysisTurn({ mockStudioAppStore, dataState, state, turn, eventsOf, toolResultFor }) {
    test('one builder request checks a prediction and saves an interactive form without copying the sample', async (t) => {
        const app = await mockStudioAppStore.createStudioApp({ userId: 'u-ver', name: 'Quotes' });
        const fields = ['job', 'hours', 'price'].map((key) => ({
            id: 'fld_' + key + '01', key, name: key, type: key === 'job' ? 'text' : 'number',
        }));
        dataState.models.set(app.id, {
            modelVersion: 1, roles: [], roleMapping: { default: 'app', byGroup: {} },
            tables: [{ id: 'tbl_quotes', key: 'quotes', name: 'Quotes', fields, access: { default: 'app', roles: {}, rowFilters: {} } }],
        });
        const previous = dataState.queryRows;
        t.after(() => { dataState.queryRows = previous; });
        dataState.queryRows = Array.from({ length: 12 }, (_, i) => ({
            id: 'rec_job' + i, job: 'Sample quote ' + i, hours: i + 1, price: i === 11 ? null : 30 + i * 5,
        }));
        dataState.rowCounts.set(app.id, { tbl_quotes: 12 });
        // The table and the only other numeric field can be inferred without a follow-up question.
        const analysis = { kind: 'predict', valueField: 'price', labelField: 'job' };
        const call = (name, input) => async (_messages, _options, emit) => emit('tool_use', { id: 'call_' + name, name, input });
        state.adapterCalls = [];
        state.script = [
            call('app_get_data_model', {}),
            call('app_preview_analysis', { analysis }),
            call('app_add_analysis', { analysis, title: 'Quote a job', dynamicInput: true }),
            call('app_finalize', {}),
        ];
        const events = await turn({ appId: app.id, message: 'Let me estimate a job price from hours worked.' });
        assert.deepStrictEqual(eventsOf(events, 'error'), []);
        assert.strictEqual(eventsOf(events, 'done')[0].data.finalized, true);
        const preview = toolResultFor(state.adapterCalls[2].messages, 'app_preview_analysis');
        assert.strictEqual(preview.summary.trainingCount, 11);
        assert.strictEqual(preview.summary.resultCount, 1);
        assert.ok(!JSON.stringify(preview).includes('Sample quote'));
        const { actionId } = toolResultFor(state.adapterCalls[3].messages, 'app_add_analysis');
        const def = state.apps.get(app.id).definition;
        assert.deepStrictEqual(def.actions[actionId].steps[0].features, ['hours']);
        const nodes = def.screens[0].sections.flatMap((section) => section.children);
        assert.ok(nodes.some((n) => n.type === 'form' && n.onSubmit === actionId));
        assert.ok(nodes.some((n) => n.type === 'analysis_result' && n.props.value.actionId === actionId));
        assert.ok(!JSON.stringify(def).includes('Sample quote'));
    });
};
