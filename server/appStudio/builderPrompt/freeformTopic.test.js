'use strict';

/**
 * The topic `freeform` (freeformTopic.mts) is judged by the real machinery: the example source
 * compiles with the repo's compiler, its stylesheet loses nothing in the block sanitiser, the
 * block cleans without findings, and the whole example builds through the builder tools on a
 * draft with an orders table and validates without errors. Every --bf-* variable the topic and
 * the react_block / custom_block entries name is one the frame really sets (FRAME_VARIABLES of
 * agent-hub …/customBlock/blockTheme.ts), and no .bf-* helper class is named unless the frame
 * defines it.
 *
 * Run: cd server && node --test appStudio/builderPrompt/freeformTopic.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const topic = require('./freeformTopic.mts');
const { compileReactSource } = require('../../stores/cms/reactBlock.mts');
const { sanitizeBlockCss } = require('../customBlock/blockCss.mts');
const { cleanReactBlock } = require('../customBlock/reactBlockShape.mts');
const { applyToolCall } = require('../builderTools');
const { emptyDefinition, COMPONENT_SPECS } = require('../componentSpecs');
const { validateAppDefinition } = require('../validate');
const { buildSystemPrompt } = require('../builderPrompt');
const { askTopic } = require('./catalogDiet.mts');

const BLOCK_THEME = path.join(__dirname, '../../../agent-hub/src/components/admin/Studio/AppStudio/runtime/components/customBlock/blockTheme.ts');

/** Replace the topic's placeholder ids with real ones ({placeholder: id}), everywhere in a value. */
function withIds(value, ids) {
    let text = JSON.stringify(value);
    for (const [stand, real] of Object.entries(ids)) text = text.split(JSON.stringify(stand)).join(JSON.stringify(real));
    return JSON.parse(text);
}

const SAMPLE_IDS = {
    [topic.FREEFORM_TABLE]: 'tbl_orders01', [topic.FREEFORM_DETAIL_SCREEN]: 'scr_detail01',
    [topic.FREEFORM_ACTION_IDS.markDone]: 'act_markdn', [topic.FREEFORM_ACTION_IDS.openOrder]: 'act_opendt',
};

test('the example source compiles with the real compiler', async () => {
    const outcome = await compileReactSource(topic.FREEFORM_SOURCE);
    assert.equal(outcome.ok, true, JSON.stringify(outcome.error || outcome.errors || '').slice(0, 600));
    assert.ok(typeof outcome.code === 'string' && outcome.code.length > 0);
});

test('the example stylesheet loses nothing in the block sanitiser, and the block cleans without findings', () => {
    assert.deepEqual(sanitizeBlockCss(topic.FREEFORM_CSS).removed, []);
    const found = [];
    const block = cleanReactBlock({ source: topic.FREEFORM_SOURCE, css: topic.FREEFORM_CSS, inputs: withIds(topic.FREEFORM_INPUTS, SAMPLE_IDS), events: withIds(topic.FREEFORM_EVENTS, SAMPLE_IDS) }, (code, at, message) => found.push({ code, at, message }), 'b');
    assert.deepEqual(found, []);
    assert.equal(block.css, topic.FREEFORM_CSS);
});

test('the example builds through the tools in the order the topic gives, compiles, and validates', async () => {
    const tableId = 'tbl_orders01';
    const fields = Object.entries(topic.FREEFORM_FIELDS).map(([key, type]) => ({
        id: `fld_${key.padEnd(6, 'x')}`, key, name: key, type,
        ...(type === 'select' ? { options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] } : {}),
    }));
    const dataModel = { tables: [{ id: tableId, key: 'orders', name: 'Orders', fields, access: { default: 'app' } }] };
    const wrap = { userId: 'u1', orgId: null, appId: null, version: null, builderSessionId: 'bs_free', def: emptyDefinition('Orders'), dataModel, datasetIds: [] };
    const home = await applyToolCall('app_add_screen', { name: 'Open orders' }, wrap);
    const detail = await applyToolCall('app_add_screen', { name: 'Order' }, wrap);
    assert.ok(!home.error && !detail.error && home.screenId !== detail.screenId, JSON.stringify([home, detail]));
    const screenId = home.screenId;
    const ids = { [topic.FREEFORM_TABLE]: tableId, [topic.FREEFORM_DETAIL_SCREEN]: detail.screenId };

    // 1. both actions in one batch, markDone first; their ids come back in that order.
    const { markDone, openOrder } = withIds(topic.FREEFORM_ACTIONS, ids);
    const set = await applyToolCall('app_set_action', { actions: [{ action: markDone }, { action: openOrder }] }, wrap);
    assert.ok(!set.error && !set.failed && set.applied === 2, JSON.stringify(set));
    ids[topic.FREEFORM_ACTION_IDS.markDone] = set.actions[0].actionId;
    ids[topic.FREEFORM_ACTION_IDS.openOrder] = set.actions[1].actionId;
    const section = await applyToolCall('app_add_section', { screenId, style: { padding: 0 } }, wrap);
    assert.ok(!section.error, JSON.stringify(section));
    const added = await applyToolCall('app_add_components', { parentId: section.sectionId, components: [{ tempId: 'b', type: 'react_block', style: { span: 12 } }] }, wrap);
    assert.ok(!added.error, JSON.stringify(added));
    const edit = await applyToolCall('app_edit_react_block', {
        nodeId: added.ids.b, source: topic.FREEFORM_SOURCE, css: topic.FREEFORM_CSS,
        inputs: withIds(topic.FREEFORM_INPUTS, ids), events: withIds(topic.FREEFORM_EVENTS, ids),
    }, wrap);
    assert.ok(!edit.error, JSON.stringify(edit).slice(0, 800));
    assert.equal(edit.compiled, true, String(edit.compileError));
    assert.deepEqual(edit._hints || [], []);

    const { errors, warnings } = validateAppDefinition(wrap.def, { dataModel, datasets: [] });
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings.filter((w) => String(w.code).startsWith('react_block.') || String(w.path).includes('props.block')), []);
});

test('every --bf-* variable the topic and the block entries name is one the frame sets; no .bf-* class is named', async () => {
    const { FRAME_VARIABLES } = await import(pathToFileURL(BLOCK_THEME).href);
    // The react frame adds two aliases of its own (AppReactBlock.tsx appFrameTheme).
    const real = new Set([...FRAME_VARIABLES.map(([, name]) => name), '--bf-font-body', '--bf-text-secondary']);
    const texts = {
        topic: topic.renderFreeformTopic(),
        react_block: COMPONENT_SPECS.react_block.description,
        custom_block: COMPONENT_SPECS.custom_block.description,
    };
    for (const [where, text] of Object.entries(texts)) {
        const named = [...new Set(text.match(/--bf-[a-z-]+[a-z]/g) || [])];
        assert.ok(named.length > 5, `${where} names the look variables`);
        for (const name of named) assert.ok(real.has(name), `${where} names ${name}, which the frame does not set`);
        assert.deepEqual(text.match(/\.bf-[a-z]/g) || [], [], `${where} names a .bf-* helper class the frame does not define`);
    }
});

test('the topic is served on request, the full prompt points at it, the core prompt does not', async () => {
    const wrap = { userId: 'u1', def: emptyDefinition('x') };
    const served = (await applyToolCall('app_inspect_catalog', { components: ['topic:freeform'] }, wrap)).topics.freeform;
    assert.strictEqual(served, topic.renderFreeformTopic());
    assert.ok(served.includes(topic.FREEFORM_SOURCE) && served.includes(topic.FREEFORM_CSS));
    const full = buildSystemPrompt({ ownerContext: 'note' });
    assert.ok(full.includes(askTopic('freeform')));
    assert.match(full, /- FREE-FORM SURFACES/);
    assert.ok(!full.includes(topic.FREEFORM_SOURCE.slice(0, 80)), 'the example is served, not cached');
    const core = buildSystemPrompt({ toolset: 'core', catalogMode: 'filtered' });
    assert.ok(!core.includes('freeform') && !core.includes('FREE-FORM') && !core.includes('react_block'));
});
