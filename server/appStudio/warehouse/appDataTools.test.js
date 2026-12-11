'use strict';

/**
 * Every builder tool that answers rows or source text is in APP_DATA_TOOLS, so its answer goes to
 * the model inside the <app-data> frame (builderPrompt/appDataFrame.mts) after aiDataPayload.mts.
 *
 * A probe: every stored row and every source row holds one marker value. Each read tool of the
 * full menu (and the writing tools that answer rows: a dry run, a preview, a trial) is called
 * through applyToolCall, as the chat and MCP call it; an answer that carries the marker comes
 * from a tool that must be in the list. A new tool that answers rows and is not listed fails here.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/appDataTools.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { APP_DATA_TOOLS } = require('../builderPrompt/appDataFrame.mts');
const { TOOL_SCHEMAS, MUTATING_TOOLS, applyToolCall } = require('../builderTools');
const { toolDeps } = require('./toolDeps.mts');
const { toolWorld, SOURCE_ID } = require('./warehouseTools.testkit');
const studioAppStore = require('../../stores/studioAppStore');
const studioAppDbStore = require('../../stores/studioAppDbStore');
const studioAppDataStore = require('../../stores/studioAppDataStore');

const MARK = 'marker-q7731';
const APP_TABLE = { id: 'tbl_app001', key: 'notes', name: 'Notes', fields: [{ id: 'fld_note01', key: 'note', name: 'Note', type: 'text' }] };
/** Tools that render a page, run an app or write a template: not readers, and too heavy for a probe. */
const NOT_PROBED = new Set(['app_screenshot', 'app_apply_template', 'app_save_as_template', 'app_finalize', 'app_run_action', 'app_run_tests', 'app_set_plan', 'app_propose_plan', 'app_mark_phase']);
/** Writing tools that answer rows: a dry run, a preview, a trial. */
const WRITERS_THAT_READ = {
    app_update_records: { tableId: APP_TABLE.id, filter: {}, values: { note: 'x' }, dry_run: true },
    app_upsert_dataset: { descriptor: { tableId: APP_TABLE.id } },
    app_run_data_job: { sourceId: SOURCE_ID, mode: 'trial' },
};
const ARGS = {
    tableId: APP_TABLE.id, sourceId: SOURCE_ID, measures: [], query: MARK.slice(0, 3), documentId: 'doc_1', runId: 'run_1',
};

/** A known name for every property it has, and an empty value of its type for each other required one. */
function argsFor(schema) {
    const props = (schema && schema.properties) || {};
    const out = {};
    for (const k of Object.keys(props)) if (Object.hasOwn(ARGS, k)) out[k] = ARGS[k];
    for (const k of (schema && schema.required) || []) {
        const p = props[k] || {};
        if (Object.hasOwn(ARGS, k)) out[k] = ARGS[k];
        else if (p.type === 'array') out[k] = [];
        else if (p.type === 'object') out[k] = {};
        else if (p.type === 'integer' || p.type === 'number') out[k] = 1;
        else if (p.type === 'boolean') out[k] = false;
        else out[k] = 'x';
    }
    return out;
}

/** The tools whose answer carries the marker but that are not in `listed`. */
function unframed(answers, listed) {
    return Object.entries(answers).filter(([name, text]) => text.includes(MARK) && !listed.has(name)).map(([name]) => name);
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((resolve) => { setTimeout(() => resolve({ error: 'probe timed out' }), ms).unref(); })]);

test('every tool whose answer carries stored or source rows is framed as app data', async (t) => {
    const world = toolWorld({ rows: Array.from({ length: 5 }, (_, i) => ({ ext_id: `k${i}`, amount: i, remark: MARK })) });
    const draft = { ...world.draft, def: { screens: [], actions: {} }, datasetIds: [{ id: 'ds_probe' }], builderSessionId: 'probe' };
    draft.dataModel.tables.push(APP_TABLE);
    const patch = (obj, key, impl) => { const was = obj[key]; obj[key] = impl; t.after(() => { obj[key] = was; }); };
    patch(studioAppStore, 'getStudioApp', async () => ({ id: draft.appId, userId: draft.userId }));
    patch(studioAppDbStore, 'query', async () => ({ rows: [{ id: 'r1', note: MARK, remark: MARK, ext_id: 'k1', created_at: '2026-01-01' }] }));
    patch(studioAppDataStore, 'getDataset', async () => ({ id: 'ds_probe', tableId: APP_TABLE.id, descriptor: { tableId: APP_TABLE.id } }));
    for (const [k, v] of Object.entries(world.deps)) patch(toolDeps, k, v);

    const answers = {};
    const probe = TOOL_SCHEMAS.map((s) => s.function).filter((f) => !MUTATING_TOOLS.has(f.name) && !NOT_PROBED.has(f.name));
    for (const f of probe) {
        const answer = await withTimeout(applyToolCall(f.name, argsFor(f.parameters), draft).catch((e) => ({ error: String(e && e.message) })), 5000);
        answers[f.name] = JSON.stringify(answer ?? null);
    }
    for (const [name, args] of Object.entries(WRITERS_THAT_READ)) {
        answers[name] = JSON.stringify(await withTimeout(applyToolCall(name, args, draft).catch((e) => ({ error: String(e && e.message) })), 5000));
    }
    // The probe reaches the rows: these answers carry the marker, so the check below has teeth.
    for (const name of ['app_query_data', 'app_inspect_source', 'app_run_data_job']) assert.ok(answers[name].includes(MARK), `${name} answered the rows: ${answers[name].slice(0, 300)}`);
    assert.deepEqual(unframed(answers, APP_DATA_TOOLS), [], 'add these tools to APP_DATA_TOOLS (builderPrompt/appDataFrame.mts) and send their rows through aiDataPayload.mts');
    assert.ok(!answers.app_get_data_model.includes(MARK), 'the data model holds no row');
});

test('the check fails for a tool that answers rows and is not listed', () => {
    const answers = { app_query_data: `{"rows":[{"note":"${MARK}"}]}`, app_new_reader: `{"rows":[{"note":"${MARK}"}]}`, app_get_draft: '{"screens":[]}' };
    assert.deepEqual(unframed(answers, APP_DATA_TOOLS), ['app_new_reader']);
});
