'use strict';
/**
 * The coordinator's plan of a team run (./teamPlan.mts): what the model wrote, checked against the
 * app and the limits of the run, and the order the agents may start in.
 * Run: cd server && node --test usecases/ai/appStudioBuilder/team/teamPlan.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readTeamPlan, cycleIn, agentCount, PLAN_TOOL } = require('./teamPlan.mts');

const ctx = (over = {}) => ({ screenIds: ['scr_home'], maxAgents: 8, builderRun: false, codeOn: true, ...over });
const partOf = (id, over = {}) => ({ id, title: id, brief: `Build ${id}.`, screens: [{ name: id }], ...over });

test('the data part comes first, a part that uses code waits for the code part, and the tests part waits for everything', () => {
    const { plan } = readTeamPlan({
        summary: 'A shop.', contract: 'Orders are in the table orders.',
        data: { brief: 'A table orders.' }, code: { brief: 'A planner component.' }, tests: { brief: 'Test saving.' },
        parts: [partOf('orders'), partOf('planning', { usesCode: true, after: ['orders'] })],
    }, ctx());
    assert.deepEqual(plan.agents.map((a) => [a.id, a.kind, a.after]), [
        ['data', 'data', []],
        ['code', 'code', ['data']],
        ['build_orders', 'build', ['data']],
        ['build_planning', 'build', ['data', 'code', 'build_orders']],
        ['tests', 'tests', ['data', 'code', 'build_orders', 'build_planning']],
    ]);
    assert.equal(plan.contract, 'Orders are in the table orders.');
    assert.deepEqual(plan.leftOut, []);
    assert.deepEqual(plan.agents.filter((a) => a.usesCode).map((a) => a.id), ['build_planning'], 'a part that places code keeps saying so: its code is held against it');
    const noCode = readTeamPlan({ summary: 'x', parts: [partOf('planning', { usesCode: true })] }, ctx()).plan;
    assert.equal(noCode.agents[0].usesCode, undefined, 'without a code part there is no code to place');
});

test('a plan the run cannot work with is answered in sentences that say what to change', () => {
    const errors = (args, c = ctx()) => readTeamPlan(args, c).errors.join(' ');
    assert.match(errors({ parts: [partOf('a')] }), /summary is empty/);
    assert.match(errors({ summary: 'x', parts: [] }), /The plan has no part/);
    assert.match(errors({ summary: 'x', parts: [partOf('a', { screens: [] })] }), /a part needs at least one screen/);
    assert.match(errors({ summary: 'x', parts: [partOf('a', { screens: [{ name: 'Same' }] }), partOf('b', { screens: [{ name: 'same' }] })] }), /the screen "same" is in two parts/);
    assert.match(errors({ summary: 'x', parts: [partOf('a', { screens: [{ name: 'Old', existingId: 'scr_gone' }] })] }), /the app has no screen scr_gone/);
    assert.match(errors({ summary: 'x', parts: [partOf('a'), partOf('a')] }), /this id is used twice/);
    assert.match(errors({ summary: 'x', parts: [partOf('a', { after: ['b'] }), partOf('b', { after: ['a'] })] }), /wait for each other in a circle/);
});

test('an existing screen is changed by the part that names it; a new screen has no id until the run makes it', () => {
    const { plan } = readTeamPlan({ summary: 'x', parts: [partOf('home', { screens: [{ name: 'Home', existingId: 'scr_home' }, { name: 'Extra' }] })] }, ctx());
    assert.deepEqual(plan.agents[0].screens, [{ name: 'Home', purpose: '', existingId: 'scr_home', id: 'scr_home' }, { name: 'Extra', purpose: '' }]);
});

test('more parts than the run may have agents: the rest is folded into the last agent, and no screen is dropped', () => {
    const { plan } = readTeamPlan({ summary: 'x', data: { brief: 'tables' }, parts: [partOf('a'), partOf('b'), partOf('c'), partOf('d')] }, ctx({ maxAgents: 3 }));
    assert.deepEqual(plan.agents.map((a) => a.id), ['data', 'build_a', 'build_b']);
    assert.deepEqual(plan.agents[2].screens.map((s) => s.name), ['b', 'c', 'd']);
    assert.match(plan.agents[2].brief, /Build c\./);
    // No limit: every part keeps its own agent.
    assert.equal(readTeamPlan({ summary: 'x', parts: [partOf('a'), partOf('b'), partOf('c')] }, ctx({ maxAgents: 0 })).plan.agents.length, 3);
});

test('the limit on agents is a ceiling: with fewer agents than kinds of work, one agent does several pieces one after the other, down to one', () => {
    const asked = { summary: 'x', data: { brief: 'tables' }, code: { brief: 'a chart' }, parts: [partOf('a', { usesCode: true }), partOf('b')], tests: { brief: 'test it' } };
    const rows = (plan) => plan.agents.map((a) => [a.id, a.worker ?? a.id, a.after]);

    // One agent: everything is its work, in the order it may start, each piece after the one before.
    const one = readTeamPlan(asked, ctx({ maxAgents: 1 })).plan;
    assert.equal(agentCount(one.agents), 1);
    assert.deepEqual(rows(one), [
        ['data', 'data', []], ['code', 'data', ['data']], ['build_a', 'data', ['data', 'code']], ['tests', 'data', ['data', 'code', 'build_a']],
    ]);
    assert.deepEqual(one.agents[2].screens.map((s) => s.name), ['a', 'b'], 'the parts were folded first: no screen is dropped');

    // Two agents: the first pieces are one agent's, the last keeps its own.
    const two = readTeamPlan(asked, ctx({ maxAgents: 2 })).plan;
    assert.equal(agentCount(two.agents), 2);
    assert.deepEqual(two.agents.map((a) => a.worker ?? a.id), ['data', 'data', 'data', 'tests']);

    // Room for every kind: nobody shares, and nothing waits for more than the plan said.
    for (const maxAgents of [5, 0]) {
        const free = readTeamPlan(asked, ctx({ maxAgents })).plan;
        assert.equal(agentCount(free.agents), 5);
        assert.ok(free.agents.every((a) => a.worker === undefined));
        assert.deepEqual(free.agents.find((a) => a.id === 'build_b').after, ['data']);
    }
});

test('a builder\'s run leaves code and tests to the owner, and code is left out where it is turned off; the person is told which', () => {
    const args = { summary: 'x', code: { brief: 'c' }, tests: { brief: 't' }, parts: [partOf('a', { usesCode: true })] };
    const builder = readTeamPlan(args, ctx({ builderRun: true })).plan;
    assert.deepEqual(builder.agents.map((a) => a.id), ['build_a']);
    assert.deepEqual(builder.agents[0].after, [], 'a part does not wait for a part that is not in the run');
    assert.deepEqual(builder.leftOut, ['studio_team.left_code_owner', 'studio_team.left_tests_owner']);
    assert.deepEqual(readTeamPlan(args, ctx({ codeOn: false })).plan.leftOut, ['studio_team.left_code_off']);
});

test('a circle in what the agents wait for is found; the plan tool names its required fields', () => {
    assert.deepEqual(cycleIn([{ id: 'a', after: ['b'] }, { id: 'b', after: ['a'] }]), ['a', 'b', 'a']);
    assert.equal(cycleIn([{ id: 'a', after: [] }, { id: 'b', after: ['a', 'unknown'] }]), null);
    assert.deepEqual(PLAN_TOOL.function.parameters.required, ['summary', 'parts']);
});

test('the coordinator picks a tier per agent: fast, thinking or deep thinking (pro, also read as deep_thinking); none or another is thinking, and folded work takes the stronger', () => {
    const { plan } = readTeamPlan({
        summary: 'x', data: { brief: 'Tables.', tier: 'deep_thinking' }, code: { brief: 'A chart.', tier: 'pro' }, tests: { brief: 'Tests.' },
        parts: [partOf('rows', { tier: 'fast' }), partOf('screens', { tier: 'standard' })],
    }, ctx());
    assert.deepEqual(plan.agents.map((a) => [a.id, a.tier]), [['data', 'pro'], ['code', 'pro'], ['build_rows', 'fast'], ['build_screens', 'thinking'], ['tests', 'thinking']]);
    const folded = readTeamPlan({ summary: 'x', parts: [partOf('a', { tier: 'fast' }), partOf('b', { tier: 'pro' })] }, ctx({ maxAgents: 1 })).plan;
    assert.deepEqual(folded.agents.map((a) => [a.id, a.tier]), [['build_a', 'pro']]);
    const part = PLAN_TOOL.function.parameters.properties.parts.items;
    assert.deepEqual(part.properties.tier.enum, ['fast', 'thinking', 'pro']);
    assert.ok(part.required.includes('tier') && PLAN_TOOL.function.parameters.properties.data.required.includes('tier'));
});
