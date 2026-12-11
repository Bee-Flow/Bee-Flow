/**
 * The tools a researcher may call (./researchTools.mts): a read-only subset of the turn's stack, grouped by source.
 *
 * Run: cd server && node --test usecases/ai/directChat/research/researchTools.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { researchToolSet, toolsForStep, activityOf, isResearchTool, toolName, MAX_RESEARCH_TOOLS } = require('./researchTools.mts');
const { tool } = require('../../../../testUtils/researchTurn.testkit');

const names = (tools) => tools.map(toolName);

test('reads are kept; side effects, cards, the browser, generators and unknown tools are dropped', () => {
    for (const name of ['agent_search', 'read_url', 'kb_search', 'nextcloud_search_files', 'read_file']) {
        assert.equal(isResearchTool(name), true, name);
    }
    for (const name of ['nextcloud_upload_file', 'gmail_send', 'ask_user', 'show_ui', 'web_screenshot', 'browse_web', 'generate_image', 'create_word_document', 'webpages_list', 'webpage_db_query', 'mcp_some_server_do_thing']) {
        assert.equal(isResearchTool(name), false, name);
    }
});

test('the tools are grouped by source; the internal fields of the stack are left off', () => {
    const turn = { directChatTools: [{ ...tool('kb_search'), _mcp: { id: 'x' } }, tool('read_url'), tool('agent_search'), tool('read_file'), tool('gmail_send')], attachments: [] };
    const set = researchToolSet(turn);
    assert.deepEqual(set.available, ['web', 'internal', 'files']);
    assert.deepEqual(names(set.bySource.web), ['agent_search', 'read_url']);
    assert.deepEqual(names(set.bySource.internal), ['kb_search']);
    assert.deepEqual(names(set.bySource.files), ['read_file']);
    assert.equal(set.bySource.internal[0]._mcp, undefined);
    assert.match(set.summary, /web: agent_search, read_url/);
});

test('web search off means no web source; attachments alone make a files source', () => {
    const set = researchToolSet({ directChatTools: [tool('kb_search')], persistedAttachments: [{ name: 'a.pdf' }] });
    assert.deepEqual(set.available, ['internal', 'files']);
    assert.match(set.summary, /web: not available/);
    assert.match(set.summary, /the files attached/);
    assert.deepEqual(researchToolSet({ directChatTools: [], attachments: [] }).available, []);
});

test('at most 64 tools', () => {
    const { READ_ONLY } = require('../../../../core/automationModel/sideEffectMap');
    const reads = [...READ_ONLY].filter(isResearchTool);
    assert.ok(reads.length > MAX_RESEARCH_TOOLS, 'enough read-only tools to pass the cap');
    const set = researchToolSet({ directChatTools: reads.map(tool), attachments: [] });
    const kept = set.bySource.web.length + set.bySource.internal.length + set.bySource.files.length;
    assert.equal(kept, MAX_RESEARCH_TOOLS);
});

test('toolsForStep gives the tools of the step\'s sources only', () => {
    const set = researchToolSet({ directChatTools: [tool('kb_search'), tool('agent_search'), tool('read_file')], attachments: [] });
    assert.deepEqual(names(toolsForStep(set, ['web'])), ['agent_search']);
    assert.deepEqual(names(toolsForStep(set, ['internal', 'files'])), ['kb_search', 'read_file']);
});

test('activityOf: a kind and a short label per tool', () => {
    assert.deepEqual(activityOf('agent_search', { queries: ['btw tarief', 'vat rate'] }), { kind: 'search', label: 'btw tarief · vat rate' });
    assert.deepEqual(activityOf('read_url', '{"url":"https://www.belastingdienst.nl/btw/"}'), { kind: 'read', label: 'www.belastingdienst.nl/btw/' });
    assert.deepEqual(activityOf('read_file', { name: 'Jaarrekening.pdf' }), { kind: 'file', label: 'Jaarrekening.pdf' });
    assert.deepEqual(activityOf('kb_search', { query: 'pricing' }), { kind: 'internal', label: 'kb_search: pricing' });
    assert.equal(activityOf('agent_search', { query: 'x'.repeat(300) }).label.length, 140);
});
