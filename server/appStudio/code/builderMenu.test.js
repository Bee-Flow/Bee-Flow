'use strict';
/**
 * What the AI builder is offered for code components in one turn (builderMenu.mts): with the switch
 * on, every band (the small one included) gets the tools to write one and a note that says code
 * components exist, when to use one and to answer in the person's language; with the switch off, no
 * band gets a code tool and the note says to tell the person so in one honest sentence. The system
 * prompts no longer say that the builder writes no code.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/builderMenu.test.js
 */

delete process.env.REDIS_URL;
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { getProfileForModel, selectToolMenu } = require('../builderModelProfiles');
const { TOOL_SCHEMAS } = require('../builderTools/schemas');
const { buildSystemPrompt } = require('../builderPrompt');
const { builderTurnMenu } = require('../builderTools/builderTurnRights.mts');
const { codeComponentsSwitch } = require('../codePolicy.mts');
const { switchMatrix } = require('../featureSwitch.testkit.mts');
const { CODE_TOOL_NAMES, CORE_CODE_TOOL_NAMES, CODE_NOTE_PREFIX, codeComponentsForTurn, codeToolMenu, renderCodeComponentsNote } = require('./builderMenu.mts');

const namesOf = (menu) => menu.map((t) => t.function.name);
const BANDS = [['core', 'claude-haiku-4-5'], ['full', 'claude-sonnet-5']];

switchMatrix(test, codeComponentsSwitch, async ({ on, orgId }) => {
    const state = await codeComponentsForTurn({ orgId });
    assert.equal(state.on, on);
    for (const [toolset, model] of BANDS) {
        const profile = getProfileForModel(model);
        assert.equal(profile.toolset, toolset);
        const base = selectToolMenu(profile, TOOL_SCHEMAS);
        const menu = codeToolMenu(base, TOOL_SCHEMAS, state, toolset);
        const code = namesOf(menu).filter((n) => n.startsWith('app_code_'));
        if (!on) assert.deepEqual(code, [], `${toolset}: no code tool while code components are off`);
        else assert.deepEqual(code.sort(), [...(toolset === 'core' ? CORE_CODE_TOOL_NAMES : CODE_TOOL_NAMES)].sort(), `${toolset}: the tools to write a code component`);
        assert.ok(namesOf(menu).includes('app_add_components'), 'placing one stays on every menu');
        assert.equal(codeToolMenu(base, TOOL_SCHEMAS, state, toolset), menu, 'the same menu object every turn (prompt cache)');
        assert.equal(new Set(namesOf(menu)).size, menu.length, 'no tool twice');
    }
    const note = renderCodeComponentsNote(state);
    assert.ok(note.startsWith(CODE_NOTE_PREFIX));
    if (on) {
        assert.match(note, /you CAN write custom code here/);
        assert.match(note, /when the user asks for a code component/);
        assert.match(note, /when no catalogue component fits/);
        assert.match(note, /app_code_component .* app_add_components \{ parentId: "<section id>", components: \[\{ type: "code_component"/s);
        assert.match(note, /signed-in screen for internal controls/);
        assert.match(note, /in the language they write in/);
        assert.match(note, /vars:.*each placement.*useVariable/);
        assert.match(note, /Never claim cross-screen persistence from a single-component test/);
        assert.match(note, /Props stay fixed.*emit:save.*mocks\.vars/);
        assert.match(note, /every new code component, keep a component test: .*app_upsert_test \{ kind: "component"/s, 'the rule: a component test per new code component');
        assert.match(note, /app_code_screen \{ name, component \}/);
    } else {
        assert.match(note, /Code components are OFF for this app/);
        assert.match(note, /ONE honest sentence, in the language they write in/);
        assert.match(note, /Never claim that this builder cannot write code/);
    }
});

test('neither system prompt says the builder writes no code; both say to answer in the user\'s language', () => {
    for (const toolset of ['core', 'full']) {
        const sys = buildSystemPrompt({ toolset, catalogText: 'CATALOG' });
        assert.doesNotMatch(sys, /never code|no custom code/i, toolset);
        assert.match(sys, /CODE COMPONENTS note/, `${toolset}: points at the note that says whether code components are on`);
        assert.match(sys, /Keep replies short, in the user's language/, toolset);
    }
});

test('a small owner model can finish, render and test a code screen and inspect the action it emits', () => {
    const base = selectToolMenu(getProfileForModel('claude-haiku-4-5'), TOOL_SCHEMAS);
    for (const state of [{ on: true }, { on: false, off: 'disabled' }]) {
        const menu = codeToolMenu(base, TOOL_SCHEMAS, state, 'core');
        const owner = new Set(namesOf(menu));
        const note = renderCodeComponentsNote(state);
        for (const name of ['app_set_shell', 'app_set_nav_groups', 'app_reorder_screens', 'app_get_action', 'app_update_step', 'app_find_nodes', 'app_get_node', 'app_set_variables', 'app_upsert_dataset', 'app_update_screen', 'app_dry_run', 'app_get_data_model']) {
            assert.ok(owner.has(name), name);
        }
        for (const name of ['app_code_render', 'app_code_screen', 'app_code_list', 'app_upsert_test', 'app_run_tests']) assert.equal(owner.has(name), state.on, name);
        for (const name of note.match(/app_[a-z_]+/g) || []) assert.ok(owner.has(name), 'every suggested tool is on the menu: ' + name);
        const step = menu.find(t => t.function.name === 'app_set_action').function.parameters.properties.action.properties.steps.items;
        if (state.on) {
            const component = menu.find(t => t.function.name === 'app_code_component').function.parameters.properties;
            assert.equal(component.source.type, 'string');
            assert.equal(component.queries.type, 'object');
        }
        for (const name of ['prompt', 'promptContext', 'output', 'schema', 'value', 'purpose', 'code', 'language', 'inputs', 'resultVar', 'guard', 'expr', 'then', 'else']) assert.ok(step.properties[name], name);
        const restricted = new Set(namesOf(builderTurnMenu(menu)));
        const restrictedNote = renderCodeComponentsNote(state, true);
        for (const name of restrictedNote.match(/app_[a-z_]+/g) || []) assert.ok(restricted.has(name), name);
        for (const name of ['app_code_screen', 'app_code_write', 'app_upsert_dataset', 'app_upsert_test', 'app_seed_records']) {
            assert.ok(!restricted.has(name), name);
            assert.ok(!restrictedNote.includes(name), name);
        }
    }
});

test('custom React menus are actionable only for an owner with code enabled', () => {
    const { renderCodeTopic } = require('../builderPrompt/codeTopic.mts');
    for (const compact of [false, true]) {
        const note = renderCodeComponentsNote({ on: true }, false, compact);
        assert.match(note, /custom React or TypeScript menu/);
        assert.match(note, /app_set_shell \{style:"none"\}/);
        assert.doesNotMatch(renderCodeComponentsNote({ on: true }, true, compact), /build it in TSX/);
        assert.doesNotMatch(renderCodeComponentsNote({ on: false, off: 'disabled' }, false, compact), /build it in TSX/);
    }
    assert.match(renderCodeTopic(), /app.navigate\("customers"\)/);
    assert.doesNotMatch(buildSystemPrompt({ toolset: 'core', catalogText: 'CATALOG' }), /Always style the native menu/);
});
