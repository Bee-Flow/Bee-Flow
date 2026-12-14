'use strict';
/**
 * What the AI builder knows about measures, the calendar and variants (measuresMenu.mts): every band,
 * the small one included, is offered the measure and calendar tools; both system prompts say that
 * these exist, which tool makes each, and that a calendar is never the app's language or date
 * format; the small prompt lists the measures binding among its kinds. A person who asked a small
 * model for a calendar and a measure was told the builder has no such object, and the model changed
 * the app's language and date format instead: the menu and the prompt lines below are what keeps
 * that from happening again.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderPrompt/measuresMenu.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { NUMERICAL_TOOL_NAMES, MEASURES_CORE_LINE, MEASURES_PROMPT_LINE, measureToolMenu } = require('./measuresMenu.mts');
const { buildSystemPrompt } = require('../builderPrompt');
const profiles = require('../builderModelProfiles');
const { TOOL_SCHEMAS } = require('../builderTools/schemas');

/** The menu a model of `toolset` gets this turn, from the band of `model`. */
function menuFor(toolset, model) {
    const profile = profiles.getProfileForModel(model);
    assert.equal(profile.toolset, toolset);
    const base = profiles.selectToolMenu(profile, TOOL_SCHEMAS);
    return { base, menu: measureToolMenu(base, TOOL_SCHEMAS, toolset) };
}

test('every band is offered the analysis, measure and calendar tools, once, in the same menu object every turn', () => {
    for (const { toolset, model } of [{ toolset: 'core', model: 'claude-haiku-4-5' }, { toolset: 'full', model: 'claude-sonnet-5' }]) {
        const { base, menu } = menuFor(toolset, model);
        const names = menu.map((tool) => tool.function.name);
        for (const name of NUMERICAL_TOOL_NAMES) assert.ok(names.includes(name), `${toolset}: ${name} is on the menu`);
        assert.equal(new Set(names).size, menu.length, `${toolset}: no tool twice`);
        assert.equal(measureToolMenu(base, TOOL_SCHEMAS, toolset), menu, `${toolset}: the same menu object every turn (prompt cache)`);
    }
});

test('both system prompts say measures, the calendar and variants exist and that a calendar is not the language or date format', () => {
    for (const [toolset, line] of [['core', MEASURES_CORE_LINE], ['full', MEASURES_PROMPT_LINE]]) {
        const sys = buildSystemPrompt({ toolset, catalogText: 'CATALOG' });
        assert.ok(sys.includes(line), `${toolset}: carries the measures paragraph`);
        assert.match(sys, /app_set_calendar/, toolset);
        assert.match(sys, /previous year/, toolset);
        assert.match(sys, /never say they do not exist/, toolset);
        assert.match(sys, /A calendar is NOT the app's language or date format: never call app_set_meta for it/, toolset);
    }
    const core = buildSystemPrompt({ toolset: 'core', catalogText: 'CATALOG' });
    assert.doesNotMatch(core, /Five kinds on this menu/, 'the small prompt no longer lists the binding kinds without measures');
    assert.match(core, /\{kind:"measures",measures,by\?\}/, 'the small prompt lists the measures binding');
});

test('the catalogue line of the large-file upload does not read as if datasets were about one field of science', () => {
    const sys = buildSystemPrompt({ toolset: 'core' });
    const line = sys.split('\n').find((l) => l.startsWith('input_dataset '));
    assert.ok(line, 'the upload is in the catalogue');
    assert.doesNotMatch(line, /genom/i);
    assert.match(line, /not the saved dataset of a chart/);
});
