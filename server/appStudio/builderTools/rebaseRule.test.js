/**
 * The register rule for writing data tools (toolRegistry.mts REBASE_RULE): every builder tool
 * that writes the data side declares how a save that finds a newer version keeps both sides'
 * work. It passes a rebase to persistDataModel (`rebase: true`), or it writes no versioned
 * document and says which exemption of REBASE_EXEMPTIONS applies (`rebaseExempt`). The base menu
 * declares it in builderTools.js (BASE_DATA_TOOL_REBASE), a registry tool on its own entry; a
 * registry tool without it does not load, and the refusal says what to add.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderTools/rebaseRule.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const registry = require('./toolRegistry.mts');
const { DATA_MODEL_TOOLS, dataToolRebase } = require('../builderTools');

/** A registry entry of a tool that writes the data model, without a rebase declaration. */
const dataTool = (over = {}) => ({
    name: 'app_zz_data',
    since: 3,
    description: 'Fixture: writes the data model.',
    schema: { type: 'object', properties: {} },
    apply: () => ({ ok: true }),
    mutating: true,
    dataModel: true,
    core: false,
    mcp: true,
    verb: { key: 'zz_fixture.act_data', en: 'Wrote data' },
    ...over,
});

test('every data tool on the menu rebases, or is exempt for a reason the register lists', () => {
    assert.ok(DATA_MODEL_TOOLS.size >= 8, 'the base data tools and the registry ones are counted');
    for (const name of DATA_MODEL_TOOLS) {
        const how = dataToolRebase(name);
        assert.ok(how === 'rebase' || Object.hasOwn(registry.REBASE_EXEMPTIONS, how), `${name}: ${registry.REBASE_RULE}`);
    }
});

test('a data tool without a rebase fails the register, and the refusal says what to add', () => {
    assert.throws(() => registry.checkTool(dataTool(), 'app_zz_data'), (e) => {
        assert.match(e.message, /builderTools\/tools\/app_zz_data\.js/);
        assert.match(e.message, /"rebase": true when it passes a rebase to persistDataModel/);
        assert.match(e.message, /"rebaseExempt": one of rows, datasets, codeFiles, tests/);
        return true;
    });
    assert.equal(registry.checkTool(dataTool({ rebase: true }), 'app_zz_data').rebase, true);
    assert.equal(registry.checkTool(dataTool({ rebaseExempt: 'rows' }), 'app_zz_data').rebaseExempt, 'rows');
});

test('the declaration itself is held to its shape', () => {
    const cases = [
        [{ rebase: 'yes' }, /"rebase" is true when present/],
        [{ rebaseExempt: 'because' }, /"rebaseExempt" is one of rows, datasets, codeFiles, tests/],
        [{ rebase: true, rebaseExempt: 'rows' }, /exclude each other/],
        [{ dataModel: undefined, rebase: true }, /"rebase": true is declared by a data tool/],
        [{ dataModel: undefined, mutating: false, rebaseExempt: 'tests' }, /declared by a tool that writes/],
    ];
    for (const [over, rx] of cases) assert.throws(() => registry.checkTool(dataTool(over), 'app_zz_data'), rx, JSON.stringify(over));
    // A tool that writes tests or code files may say so without being a data tool.
    assert.equal(registry.checkTool(dataTool({ dataModel: undefined, rebaseExempt: 'codeFiles' }), 'app_zz_data').rebaseExempt, 'codeFiles');
});

test('the exemptions are the listed few, each with its reason, and these tools use them today', () => {
    assert.deepEqual(Object.keys(registry.REBASE_EXEMPTIONS), ['rows', 'datasets', 'codeFiles', 'tests']);
    for (const [kind, reason] of Object.entries(registry.REBASE_EXEMPTIONS)) assert.ok(reason.length > 40, `${kind} says why`);
    const exempt = [...DATA_MODEL_TOOLS].filter((n) => dataToolRebase(n) !== 'rebase').sort().map((n) => [n, dataToolRebase(n)]);
    assert.deepEqual(exempt, [
        ['app_propose_field_change', 'rows'],
        ['app_remove_dataset', 'datasets'],
        ['app_run_data_job', 'rows'],
        ['app_run_derive', 'rows'],
        ['app_seed_records', 'rows'],
        ['app_update_records', 'rows'],
        ['app_upsert_dataset', 'datasets'],
        ['app_upsert_measure_dataset', 'datasets'],
    ]);
});

test('a tool that declares a rebase passes one: a data model save without it is refused, nothing saved', async () => {
    const { persistDataModel } = require('./dataToolsShared');
    const res = await persistDataModel({ appId: 'app_1', userId: 'u1' }, { tables: [] }, {});
    assert.match(res.error, /passes a rebase/);
});
