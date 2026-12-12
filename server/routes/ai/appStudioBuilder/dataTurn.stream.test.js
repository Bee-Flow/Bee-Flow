'use strict';
/**
 * The assistant in the Data area, over the real POST /builder/stream on PGlite
 * (testUtils/studioAppBuilders.js). Only the model is scripted.
 *
 *   - a turn in the Data area offers the data tools of its view, and its answer carries a receipt
 *     (tokens in and out, tool calls, time) that is sent and kept for a reload;
 *   - a turn elsewhere in the editor keeps the whole menu and has no receipt;
 *   - at its budget the turn is told to answer, and when it calls a tool again it ends with a line
 *     in the person's language.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/dataTurn.stream.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_APP_DESIGN_BRIEF = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { useBuilderOrg, OWNER } = require('../../../testUtils/studioAppBuilders');

const org = useBuilderOrg();

/** @type {Array<(onEvent: (type: string, data: unknown) => void) => void>} */
const script = [];
const usage = { prompt_tokens: 100, completion_tokens: 20 };
const call = (id, name, input) => (onEvent) => { onEvent('tool_use', { id, name, input }); onEvent('done', usage); };
const say = (text) => (onEvent) => { onEvent('text', { text }); onEvent('done', usage); };

/** What each model round was given. */
const seen = [];
require('../../../core/providers').getAdapter = () => ({
    supportsVision: () => false,
    async stream(_key, _url, _model, messages, options, onEvent) {
        seen.push({ text: JSON.stringify(messages), tools: (options.tools || []).map((t) => t.function.name) });
        (script.shift() ?? say('Done.'))(onEvent);
    },
});
require('../../../usecases/ai/appStudioBuilder/modelSelection').resolveBuilderModel = async () => ({
    resolvedTier: 'thinking', modelId: 'scripted-model', tier: {}, cfg: { providerType: 'mock', url: '', apiKey: 'k' },
});

let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let builderApi;

function eventsOf(text) {
    return text.split('\n\n').map((block) => {
        const ev = /^event: (.+)$/m.exec(block);
        const data = /^data: (.+)$/m.exec(block);
        return ev && data ? { event: ev[1], data: JSON.parse(data[1]) } : null;
    }).filter(Boolean);
}

const turn = (message, context) => builderApi.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message, ...(context ? { context } : {}) } });

before(async () => {
    appId = await org.setup({ definition: { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } });
    await require('../../../stores/studioAppDataStore').saveDataModel(appId, OWNER.id, require('../../../appStudio/dataModel').canonicalizeDataModel({
        roles: [], roleMapping: { default: 'app', byGroup: {} },
        tables: [{ id: 'tbl_deals', key: 'deals', name: 'Deals', fields: [{ id: 'fld_title', key: 'title', type: 'text' }] }],
    }).model);
    const mount = express.Router();
    mount.use('/builder', require('../appStudioBuilder'));
    builderApi = org.serve(mount);
}, { timeout: 120_000 });
after(() => org.close());

test('a turn in the Data area offers the data tools of its view and answers with a receipt that a reload keeps', async () => {
    seen.length = 0;
    script.push(call('d1', 'app_get_data_model', { view: 'overview' }), say('One table, Deals, with one column.'));
    const res = await turn('What tables are there?', { dataView: 'tables' });
    assert.equal(res.status, 200, res.text);
    const events = eventsOf(res.text);
    assert.equal(events.find((e) => e.event === 'error'), undefined, res.text);
    assert.ok(seen[0].tools.includes('app_get_data_model'), seen[0].tools.join());
    assert.ok(seen[0].tools.length <= 9 && !seen[0].tools.includes('app_add_screen'), seen[0].tools.join());
    assert.match(seen[0].text, /t1 Deals \[tbl_deals · deals\]/, 'the digest names the table by its handle');

    const receipt = events.find((e) => e.event === 'receipt');
    assert.ok(receipt, 'a receipt is sent');
    assert.equal(receipt.data.inputTokens, 200);
    assert.equal(receipt.data.outputTokens, 40);
    assert.equal(receipt.data.toolCalls, 1);
    assert.ok(receipt.data.ms >= 0);
    const order = events.map((e) => e.event);
    assert.ok(order.indexOf('receipt') < order.indexOf('done'), order.join());

    const saved = await require('../../../stores/studioAppStore').getBuilderSession(appId, OWNER.id);
    const reply = saved.messages.filter((m) => m.role === 'assistant').at(-1);
    assert.deepEqual(reply.receipt, receipt.data, 'the saved reply keeps its receipt');
});

test('a turn elsewhere in the editor keeps the whole menu and has no receipt', async () => {
    seen.length = 0;
    const res = await turn('Add a screen for deals');
    assert.equal(res.status, 200, res.text);
    assert.ok(seen[0].tools.includes('app_add_screen'), seen[0].tools.join());
    assert.equal(eventsOf(res.text).find((e) => e.event === 'receipt'), undefined);
});

test('at its budget a data turn is told to answer, and ends with a line when it calls a tool again', async () => {
    seen.length = 0;
    process.env.STUDIO_DATA_TURN_TOOL_CALLS = '1';
    try {
        script.push(
            call('b1', 'app_get_data_model', { view: 'overview' }),
            call('b2', 'app_query_data', { tableId: 'tbl_deals' }),
            say('never read'),
        );
        const res = await turn('Look at every table in detail', { dataView: 'tables' });
        assert.equal(res.status, 200, res.text);
        assert.equal(seen.length, 2, 'no third round');
        assert.match(seen[1].text, /DATA BUDGET/, 'the second round is told to answer');
        const lines = eventsOf(res.text).filter((e) => e.event === 'message').map((e) => e.data.content).join('');
        assert.match(lines, /I stopped here: this question used the budget of one turn/);
    } finally {
        delete process.env.STUDIO_DATA_TURN_TOOL_CALLS;
        script.length = 0;
    }
});
