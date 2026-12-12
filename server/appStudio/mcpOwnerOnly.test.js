'use strict';
/**
 * Over MCP the builder role holds only while its person may build apps (./mcpOwnerOnly.mts), as on
 * every editor door: one who lost the right hears what a stranger hears.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mcpOwnerOnly.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withBuildRight, mcpToolRefusal, BUILDER_TOOL_OVER_MCP } = require('./mcpOwnerOnly.mts');

const APP = { id: 'app_1', userId: 'owner' };
const listed = async (app, userId) => (userId === app.userId ? 'owner' : 'builder');

test('a builder who may no longer build apps is no builder over MCP', async () => {
    const roleOf = withBuildRight(listed, () => async (userId) => userId !== 'u_lost');
    assert.equal(await roleOf(APP, 'u_bea'), 'builder');
    assert.equal(await roleOf(APP, 'u_lost'), null);
    assert.equal(await roleOf(APP, 'owner'), 'owner');
    assert.equal((await mcpToolRefusal(APP, 'app_1', 'u_bea', roleOf)).error, BUILDER_TOOL_OVER_MCP);
    assert.notEqual((await mcpToolRefusal(APP, 'app_1', 'u_lost', roleOf)).error, BUILDER_TOOL_OVER_MCP);
    // A failing check answers as for a stranger.
    assert.equal(await withBuildRight(listed, () => async () => { throw new Error('down'); })(APP, 'u_bea'), null);
});
