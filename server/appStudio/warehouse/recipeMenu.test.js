'use strict';
/**
 * The recipe tools of model tables on the AI builder's menu (recipeMenu.mts): offered only while the
 * assistant in the query editor is on, which needs the warehouse too. Off, the menu is the one the
 * builder had without these tools (same tools, same order, same schemas), one object per turn, and
 * the editor's note names none of them. The turn as promptAssembly.js builds it follows the switches.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/recipeMenu.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { getProfileForModel, selectToolMenu } = require('../builderModelProfiles');
const { TOOL_SCHEMAS } = require('../builderTools/schemas');
const { queryAiSwitch } = require('./queryAiSwitch.mts');
const { warehouseSwitch } = require('./warehouseSwitch.mts');
const { switchMatrix, withSwitchCase, SWITCH_CASES, TEST_ORG_ID } = require('../featureSwitch.testkit.mts');
const { RECIPE_TOOL_NAMES, recipeToolsForTurn, recipeToolMenu } = require('./recipeMenu.mts');
const { renderEditorContextNote } = require('../../usecases/ai/appStudioBuilder/turnNotes');

const namesOf = (menu) => menu.map((t) => t.function.name);
const BANDS = [['core', 'claude-haiku-4-5'], ['full', 'claude-sonnet-5']];

/** Run `fn` with STUDIO_WH_ENABLED set to `value`, then put it back. */
async function withWarehouseEnv(value, fn) {
    const before = process.env[warehouseSwitch.env];
    process.env[warehouseSwitch.env] = value;
    try { await fn(); } finally { if (before === undefined) delete process.env[warehouseSwitch.env]; else process.env[warehouseSwitch.env] = before; }
}

test('the full schema list has the three recipe tools', () => {
    assert.deepEqual(namesOf(TOOL_SCHEMAS).filter((n) => RECIPE_TOOL_NAMES.includes(n)).sort(), [...RECIPE_TOOL_NAMES].sort());
});

switchMatrix((name, fn) => test(name, () => withWarehouseEnv('1', fn)), queryAiSwitch, async ({ on, orgId }) => {
    assert.equal(await recipeToolsForTurn({ orgId }), on);
    for (const [, model] of BANDS) {
        const base = selectToolMenu(getProfileForModel(model), TOOL_SCHEMAS);
        const menu = recipeToolMenu(base, on);
        if (on) assert.equal(menu, base, 'on: the menu as it was');
        else {
            assert.deepEqual(namesOf(menu).filter((n) => RECIPE_TOOL_NAMES.includes(n)), [], 'off: no recipe tool');
            assert.deepEqual(menu, base.filter((t) => !RECIPE_TOOL_NAMES.includes(t.function.name)), 'off: every other tool, in its order, with its schema');
        }
        assert.equal(recipeToolMenu(base, on), menu, 'the same menu object every turn (prompt cache)');
    }
});

test('with the warehouse off the recipe tools stay off, the assistant in the query editor on or not', async () => {
    await withWarehouseEnv('0', () => withSwitchCase(queryAiSwitch, SWITCH_CASES.find((c) => c.on), async () => {
        assert.equal(await recipeToolsForTurn({ orgId: TEST_ORG_ID }), false);
    }));
});

test('the turn as assembled: with every switch off the menu has no recipe tool, and the editor note names none', async () => {
    const before = { wh: process.env.STUDIO_WH_ENABLED, ai: process.env.STUDIO_QUERY_AI_ENABLED };
    delete process.env.STUDIO_WH_ENABLED;
    delete process.env.STUDIO_QUERY_AI_ENABLED;
    try {
        // No database: the three best-effort lookups the assembly makes are stubbed.
        require('../../stores/configStore').getConfig = async () => null;
        require('../../stores/automationStore').getAutomationsForUser = async () => [];
        require('../../automation/builderDocumentCatalog').buildDocumentCatalogForUser = async () => [];
        const { assembleTurnPrompt } = require('../../usecases/ai/appStudioBuilder/promptAssembly');
        const editorContext = { kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 1, stepKind: 'filter' };
        const r = await assembleTurnPrompt({
            send: () => {}, userId: 'u1', modelId: 'claude-sonnet-5', resolvedTier: 'balanced',
            draftWrap: { def: { schemaVersion: 3, meta: {}, screens: [] }, userId: 'u1', orgId: 'org_off' },
            editorContext, inboundImages: [], effectiveMessage: 'Change this step',
        });
        const names = r.tools.map((t) => t.function?.name || t.name);
        assert.deepEqual(names.filter((n) => RECIPE_TOOL_NAMES.includes(n)), []);
        assert.ok(names.includes('app_inspect_source'), 'the tools the builder had stay');
        const text = JSON.stringify(r.messages);
        for (const n of RECIPE_TOOL_NAMES) assert.equal(text.includes(n), false, `${n} is not in the prompt`);
    } finally {
        for (const [k, v] of [['STUDIO_WH_ENABLED', before.wh], ['STUDIO_QUERY_AI_ENABLED', before.ai]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
});

test('the editor note names the recipe tools only while the menu has them', () => {
    const context = { kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 0, stepKind: 'from' };
    assert.match(renderEditorContextNote(context, { recipeTools: true }), /app_preview_recipe.*app_propose_column.*app_set_recipe/);
    const off = renderEditorContextNote(context, { recipeTools: false });
    assert.match(off, /recipe step to change: step 1 \(from\) of the model table tbl_mod001/);
    for (const n of RECIPE_TOOL_NAMES) assert.equal(off.includes(n), false, n);
});
