/**
 * A tool that writes ROWS (or nothing, in a dry run) and never the app definition, such as
 * app_run_derive, is not followed by a save of the draft: the definition it loaded at the start
 * of a long run is stale by its end, and saving it would put it back over an editor's autosave
 * and bump the version on every status poll. It still counts as a write for MCP clients.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderTools.rowsOnly.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { savesDraftAfter, MUTATING_TOOLS } = require('./builderTools');
const { checkTool } = require('./builderTools/toolRegistry.mts');
const mcpBuilder = require('./mcpBuilder');

test('app_run_derive is a write that saves no draft; a definition tool still saves', () => {
    assert.equal(typeof savesDraftAfter, 'function');
    assert.equal(savesDraftAfter('app_run_derive'), false);
    assert.equal(savesDraftAfter('app_upsert_table'), true);
    assert.equal(savesDraftAfter('app_set_meta'), true);
    assert.equal(savesDraftAfter('app_get_draft'), false, 'a read saves nothing');
    assert.ok(MUTATING_TOOLS.has('app_run_derive'), 'discuss mode and the confirm card still see it as a change');
});

test('over MCP app_run_derive is still announced as a write', () => {
    const tool = mcpBuilder.buildToolList().find((t) => t.name === 'app_run_derive');
    assert.ok(tool);
    assert.equal(tool.annotations.readOnlyHint, false);
});

test('the registry takes rowsOnly only as a flag of a mutating tool', () => {
    const base = {
        name: 'app_x_rows', since: 3, description: 'x', schema: { type: 'object', properties: {} },
        apply: () => ({}), core: false, mcp: false, verb: { key: 'ns.x', en: 'Did x' },
    };
    assert.doesNotThrow(() => checkTool({ ...base, mutating: true, rowsOnly: true }));
    assert.throws(() => checkTool({ ...base, mutating: false, rowsOnly: true }), /rowsOnly/);
    assert.throws(() => checkTool({ ...base, mutating: true, rowsOnly: 'yes' }), /rowsOnly/);
});
