// @typecheck
/**
 * A Nextcloud tool description that sends the model to another tool names it
 * as it is offered: nextcloud_list_files, not list_files (no tool has that name).
 *
 * Run: cd server && node --test integrations/nextcloudFiles/toolDefinitions.test.js
 */
const test = require('node:test');
const assert = require('node:assert');

const { NEXTCLOUD_TOOLS } = require('./toolDefinitions');
const { NEXTCLOUD_ACTIVITY_TOOLS } = require('../nextcloudActivityTools');

test('descriptions name the Nextcloud file tools by their real names', () => {
    const offered = new Set([...NEXTCLOUD_TOOLS, ...NEXTCLOUD_ACTIVITY_TOOLS].map((t) => t.function.name));
    for (const tool of [...NEXTCLOUD_TOOLS, ...NEXTCLOUD_ACTIVITY_TOOLS]) {
        const text = JSON.stringify(tool.function);
        for (const name of ['list_files', 'search_files']) {
            assert.ok(offered.has(`nextcloud_${name}`), `nextcloud_${name} exists`);
            const bare = new RegExp(`(?<!nextcloud_)\\b${name}\\b`);
            assert.doesNotMatch(text, bare, `${tool.function.name} names ${name} without its nextcloud_ prefix`);
        }
    }
});
