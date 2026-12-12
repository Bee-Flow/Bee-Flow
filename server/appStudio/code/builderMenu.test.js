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

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { getProfileForModel, selectToolMenu } = require('../builderModelProfiles');
const { TOOL_SCHEMAS } = require('../builderTools/schemas');
const { buildSystemPrompt } = require('../builderPrompt');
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
        assert.match(note, /app_code_component .* app_add_components \{ type: "code_component"/s);
        assert.match(note, /in the language they write in/);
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
