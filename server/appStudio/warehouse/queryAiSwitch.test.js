/**
 * The switch of the AI in the query editor: off at release, per installation and per organisation,
 * and off whenever the warehouse is.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/queryAiSwitch.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { queryAiSwitch, queryAiAvailability, QUERY_AI_OFF } = require('./queryAiSwitch.mts');
const { warehouseSwitch } = require('./warehouseSwitch.mts');
const { withSwitchCase, SWITCH_CASES } = require('../featureSwitch.testkit.mts');

test('it is off at release: no value set means off', async () => {
    const before = process.env.STUDIO_QUERY_AI_ENABLED;
    delete process.env.STUDIO_QUERY_AI_ENABLED;
    try {
        assert.equal(queryAiSwitch.defaultOn, false);
        assert.equal(queryAiSwitch.installationOn(), false);
    } finally { if (before !== undefined) process.env.STUDIO_QUERY_AI_ENABLED = before; }
});

const withWarehouse = async (fn) => {
    const before = process.env.STUDIO_WH_ENABLED;
    process.env.STUDIO_WH_ENABLED = '1';
    try { await fn(); } finally { if (before === undefined) delete process.env.STUDIO_WH_ENABLED; else process.env.STUDIO_WH_ENABLED = before; }
};

for (const c of SWITCH_CASES) {
    test(`query_ai: ${c.name}`, () => withWarehouse(() => withSwitchCase(queryAiSwitch, c, async () => {
        const answer = await queryAiAvailability('org_switch_test');
        assert.equal(answer.ok, c.on);
        if (!c.on) {
            assert.equal(answer.code, QUERY_AI_OFF);
            assert.ok(answer.message.includes('STUDIO_QUERY_AI_ENABLED') || answer.message.includes('organisation'), answer.message);
        }
    })));
}

test('it is off whenever the warehouse is, and says so', async () => {
    const before = process.env.STUDIO_WH_ENABLED;
    process.env.STUDIO_WH_ENABLED = '0';
    process.env.STUDIO_QUERY_AI_ENABLED = '1';
    try {
        const answer = await queryAiAvailability(null);
        assert.equal(answer.ok, false);
        assert.match(answer.message, /STUDIO_WH_ENABLED|Loading data at scale/);
        assert.equal(warehouseSwitch.installationOn(), false);
    } finally {
        delete process.env.STUDIO_QUERY_AI_ENABLED;
        if (before === undefined) delete process.env.STUDIO_WH_ENABLED; else process.env.STUDIO_WH_ENABLED = before;
    }
});
