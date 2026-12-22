'use strict';
/**
 * The switch and the limits of a build by several AI agents (./teamBuildPolicy.mts).
 * Run: cd server && node --test appStudio/teamBuildPolicy.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { teamBuildSwitch, teamBuildOn, teamBuildOnFor, teamLimits, teamPlanWaits, teamAlwaysApprove, teamAgentTierRule, agentTierKey, TEAM_WORK_MODES } = require('./teamBuildPolicy.mts');
const { switchMatrix, withSwitchCase } = require('./featureSwitch.testkit.mts');

const LIMITS = ['STUDIO_APP_TEAM_PARALLEL', 'STUDIO_APP_TEAM_MAX_AGENTS', 'STUDIO_APP_TEAM_FIX_ROUNDS', 'STUDIO_APP_TEAM_MAX_TOKENS', 'STUDIO_APP_TEAM_MAX_COST_CENTS', 'STUDIO_APP_TEAM_REPLANS'];

/** Run `fn` with these env values, then put the old ones back. */
function withEnv(values, fn) {
    const before = Object.fromEntries(LIMITS.map((name) => [name, process.env[name]]));
    for (const name of LIMITS) { if (values[name] === undefined) delete process.env[name]; else process.env[name] = values[name]; }
    try { return fn(); } finally {
        for (const name of LIMITS) { if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; }
    }
}

switchMatrix(test, teamBuildSwitch, async ({ on, orgId }) => {
    assert.equal(await teamBuildOn(orgId), on);
});

test('team is available by default, and an organisation cannot turn it on against an installation off switch', async () => {
    assert.equal(teamBuildSwitch.defaultOn, true);
    assert.equal(teamBuildSwitch.env, 'STUDIO_APP_TEAM_BUILD_ENABLED');
    await withSwitchCase(teamBuildSwitch, { name: 'unset', env: undefined, organization: undefined, on: true }, async () => {
        assert.equal(await teamBuildOn('org_switch_test'), true);
        assert.equal(teamBuildSwitch.installationOn(), true);
    });
    await withSwitchCase(teamBuildSwitch, { name: 'installation off', env: '0', organization: true, on: false }, async () => {
        assert.equal(await teamBuildOn('org_switch_test'), false);
        assert.equal(teamBuildSwitch.installationOn(), false);
    });
});

test('the limits have generous defaults, 0 is no limit, and a value that is no number of that kind gives the default', () => {
    withEnv({}, () => assert.deepEqual(teamLimits(), { parallel: 4, maxAgents: 8, fixRounds: 2, maxTokens: 3_000_000, maxCostCents: 0, replans: 3 }));
    withEnv({ STUDIO_APP_TEAM_PARALLEL: '0', STUDIO_APP_TEAM_MAX_AGENTS: '0', STUDIO_APP_TEAM_FIX_ROUNDS: '0', STUDIO_APP_TEAM_MAX_TOKENS: '0', STUDIO_APP_TEAM_MAX_COST_CENTS: '250', STUDIO_APP_TEAM_REPLANS: '0' }, () => {
        assert.deepEqual(teamLimits(), { parallel: 0, maxAgents: 0, fixRounds: 0, maxTokens: 0, maxCostCents: 250, replans: 0 });
    });
    withEnv({ STUDIO_APP_TEAM_PARALLEL: '12', STUDIO_APP_TEAM_MAX_AGENTS: '-3', STUDIO_APP_TEAM_FIX_ROUNDS: 'many' }, () => {
        const limits = teamLimits();
        assert.equal(limits.parallel, 12);
        assert.equal(limits.maxAgents, 8, 'a negative number is ignored');
        assert.equal(limits.fixRounds, 2, 'a word is ignored');
    });
});

test('the work mode decides whether the plan waits for the person; the installation can make every plan wait', () => {
    const before = process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE;
    try {
        delete process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE;
        assert.equal(teamAlwaysApprove(), false);
        assert.deepEqual(TEAM_WORK_MODES.map((mode) => [mode, teamPlanWaits(mode)]), [['describe', true], ['plan', true], ['build', false]]);
        assert.equal(teamPlanWaits(undefined), true, 'a request without a mode waits');
        process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE = '1';
        assert.equal(teamPlanWaits('build'), true, 'the floor: also "Change it right away" waits');
    } finally {
        if (before === undefined) delete process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE; else process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE = before;
    }
});

test('the coordinator picks each agent\'s tier unless the operator names one; "same" is the person\'s tier', () => {
    assert.deepEqual(teamAgentTierRule({}), { kind: 'plan' }, 'unset: the coordinator decides');
    assert.deepEqual(teamAgentTierRule({ STUDIO_APP_TEAM_AGENT_TIER: '  ' }), { kind: 'plan' });
    assert.deepEqual(teamAgentTierRule({ STUDIO_APP_TEAM_AGENT_TIER: ' fast ' }), { kind: 'tier', tier: 'fast' });
    assert.deepEqual(teamAgentTierRule({ STUDIO_APP_TEAM_AGENT_TIER: 'custom:eu-small' }), { kind: 'tier', tier: 'custom:eu-small' });
    assert.deepEqual(teamAgentTierRule({ STUDIO_APP_TEAM_AGENT_TIER: 'Same' }), { kind: 'person' });
});

test('the tiers a coordinator picks from are fast, thinking and deep thinking, by the keys the tier mapping resolves', () => {
    assert.deepEqual(['fast', 'Thinking', 'pro', 'deep_thinking', 'Deep thinking'].map(agentTierKey), ['fast', 'thinking', 'pro', 'pro', 'pro']);
    for (const other of ['standard', 'writer', 'auto', '', null, 3]) assert.equal(agentTierKey(other), null, String(other));
});

test('one rule for offering a team and for starting one: the app\'s organisation decides, and an app without one follows the person\'s', async () => {
    // The organisation of the test turned team builds off; the installation has them on.
    await withSwitchCase(teamBuildSwitch, { name: 'off for one organisation', env: '1', organization: false, on: false }, async () => {
        assert.equal(await teamBuildOnFor('org_switch_test', 'org_other'), false, 'the app\'s organisation said no');
        assert.equal(await teamBuildOnFor('org_other', 'org_switch_test'), true, 'the person\'s organisation does not overrule the app\'s');
        assert.equal(await teamBuildOnFor(null, 'org_switch_test'), false, 'an app without an organisation follows the person\'s: offered and started by the same answer');
        assert.equal(await teamBuildOnFor(undefined, undefined), true, 'nobody\'s organisation: the installation decides');
    });
});
