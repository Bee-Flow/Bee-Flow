'use strict';
/**
 * Every integration tool the webpage builder's prompt and its bridge tools name
 * as an example exists in the tool registry. webpage_grant_integration refuses
 * an unknown name ("Unknown tool"), so a model that copies a made-up example
 * spends a round on the error and promises an integration that cannot exist.
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { webpageSystemPrompt } = require('./systemPrompt');
const { WEBPAGE_BRIDGE_TOOLS } = require('../../../integrations/webpageBridgeTools');
const { findOwnerOfTool } = require('../../../automation/toolRegistry');

// The page builder's own tools and the page bridges are not registry tools.
const NOT_REGISTRY = /^(webpage|beeflow|page)_/;
const quotedToolNames = (text) => [...String(text).matchAll(/[`"]([a-z]+_[a-z_]+)[`"]/g)]
    .map((m) => m[1]).filter((n) => !NOT_REGISTRY.test(n));

test('the integration tools the webpage builder names as examples exist', () => {
    const prompt = webpageSystemPrompt({
        webpage: { name: 'P' }, today: 'Monday', runtimeBlock: '', planningRule: '', sourceSummary: '', searchAvailable: true,
        kbContext: '', selectionContext: '', timezone: 'UTC',
    });
    const bridgeText = JSON.stringify(WEBPAGE_BRIDGE_TOOLS);
    const integrationLines = prompt.split('\n').filter((l) => /webpage_grant_integration|beeflowIntegrations\.run/.test(l));
    const named = [...new Set([...integrationLines.flatMap(quotedToolNames), ...quotedToolNames(bridgeText)])];
    assert.ok(named.includes('nextcloud_read_file'), 'the Study Studio recipe grants the Nextcloud read tool');
    const unknown = named.filter((n) => !findOwnerOfTool(n));
    assert.deepEqual(unknown, [], 'example tool names the registry does not know');
    assert.doesNotMatch(prompt + bridgeText, /\bslack\b/i, 'there is no Slack integration to grant');
});
