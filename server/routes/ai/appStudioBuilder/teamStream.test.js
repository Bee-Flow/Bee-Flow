'use strict';
/**
 * A build by several AI agents under a coordinator, over the real POST /builder/team/stream behind
 * its real gates, on PGlite, with the real builder loop and the real part saves. Only the model is
 * scripted (./teamStream.testkit.js): each agent reads its own script.
 *
 *   - the switch off: the route answers as an address that does not exist, no model is asked;
 *   - three agents at the same moment each build their own screen, and all three land;
 *   - an agent that writes a part of another agent, a tool that is not its own, or the data model
 *     is refused by the server with a sentence that names the owner; nothing of the call is kept,
 *     and the owner hears of it;
 *   - a part a person changed while its agent was building is not overwritten: the agent's work is
 *     applied again on top, and both are in the app;
 *   - a second run on an app that is being built is refused.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, after: afterGate, gate, part, screenOf, sectionNames, lastToolResult, COORDINATOR, OWNER, OUTSIDER } = require('./teamStream.testkit');

const kit = useTeamKit();
let appId = '';

const threeParts = {
    summary: 'Three agents build the shop: orders, customers and reports.',
    contract: 'Orders live in the table orders with the field title.',
    parts: [
        { id: 'orders', title: 'Orders', brief: 'The list of orders.', screens: [{ name: 'Orders', purpose: 'All orders.' }] },
        { id: 'customers', title: 'Customers', brief: 'The list of customers.', screens: [{ name: 'Customers' }] },
        { id: 'reports', title: 'Reports', brief: 'Totals per month.', screens: [{ name: 'Reports' }] },
    ],
};

before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
after(() => kit.close());
// These tests are about a run that works: the kit sends "Change it right away", so the plan starts at once
// (./teamStream.approval.test.js has the modes in which it waits).
beforeEach(() => { kit.reset(); process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1'; });

test('the server off switch hides Team and refuses its route; the ordinary assistant remains unchanged', async () => {
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '0';
    const res = await kit.run(appId, 'Build a shop');
    assert.equal(res.status, 404, res.text);
    assert.equal(res.body.code, 'team_build_off');
    assert.equal(kit.seen.length, 0, 'no model call was made');
    // The saved session is what it always was: nothing in it says a team could build here.
    const off = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    assert.deepEqual(Object.keys(off.body), ['snapshot']);

    // The assistant's own turn, on or off: the same menu, without the team's tools.
    const menus = [];
    for (const value of ['0', undefined]) {
        if (value === undefined) delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
        else process.env.STUDIO_APP_TEAM_BUILD_ENABLED = value;
        kit.reset();
        const turn = await kit.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message: 'What is in this app?' } });
        assert.equal(turn.status, 200, turn.text);
        menus.push(kit.seen[0].tools.join());
        assert.equal(kit.seen.length, 1, 'one ordinary assistant call; no team agents started');
        assert.doesNotMatch(kit.seen[0].text, /TEAM RUN/);
    }
    assert.equal(menus[0], menus[1], 'the switch does not change the assistant\'s own menu');
    assert.ok(!menus[0].includes('app_plan_team') && !menus[0].includes('app_ask_coordinator'));
    // Unset is on by default, so the saved session offers an explicit Team choice.
    const on = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    assert.deepEqual(on.body.team, { enabled: true });
});

test('Team is available by default, but an ordinary builder request does not start team agents', async () => {
    delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
    const session = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    assert.deepEqual(session.body.team, { enabled: true });

    kit.play(COORDINATOR, say('The app is ready for the next change.'));
    const turn = await kit.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message: 'What is in this app?' } });
    assert.equal(turn.status, 200, turn.text);
    assert.equal(kit.seen.length, 1, 'the ordinary path spent one assistant call and started no team agents');
    assert.ok(!kit.seen[0].tools.includes('app_plan_team') && !kit.seen[0].tools.includes('app_ask_coordinator'));
});

test('checked editor selection reaches only the planning coordinator, without replacing the team menu', async () => {
    // Keep this multi-agent write away from the shared app used by later assertions.
    const contextAppId = await kit.setup();
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'One agent.', parts: [{ id: 'focused', title: 'Focused', brief: 'The focused screen.', screens: [{ name: 'Focused' }] }],
    }), say('One agent.'));
    kit.play(part('Focused'), call('app_add_section', (ctx) => ({ screenId: ctx.screen('Focused'), name: 'Built.' })), fill(), say('Built.'));
    const res = await kit.run(contextAppId, 'Build the selected part', { context: {
        screenId: 'screen_context', selectedNodeIds: ['node_selected', 'x'.repeat(65)],
        dataView: 'table', unknownInstruction: 'RAW_CONTEXT_MUST_NOT_REACH_THE_MODEL',
    } });
    assert.equal(res.status, 200, res.text);

    const coordinator = kit.seen.find((round) => round.who === COORDINATOR);
    const worker = kit.seen.find((round) => round.who === part('Focused'));
    assert.match(coordinator.text, /selected component\(s\): node_selected/);
    assert.match(coordinator.text, /open screen: screen_context/);
    assert.doesNotMatch(coordinator.text, /RAW_CONTEXT_MUST_NOT_REACH_THE_MODEL|x{65}/, 'unknown and overlong fields were stripped');
    assert.ok(coordinator.tools.includes('app_plan_team'), 'the selected Data tab did not replace the coordinator team menu');
    assert.doesNotMatch(worker.text, /node_selected|screen_context|selected component/, 'workers receive no editor selection');
});

test('a person without an owner or builder role cannot start a team run', async () => {
    delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
    const res = await kit.run(appId, 'Build a shop', { user: OUTSIDER });
    assert.equal(res.status, 404, res.text);
    assert.equal(kit.seen.length, 0, 'role check refused before any model call');
});

test('three agents build their own screen at the same moment, and all three land', async () => {
    // Every agent holds its first step until all three have started: one after the other would never get past it.
    const all = gate();
    let started = 0;
    const together = (step) => async (onEvent, ctx) => {
        started += 1;
        if (started === 3) all.open();
        await all.waiting;
        await step(onEvent, ctx);
    };
    kit.play(COORDINATOR, call('app_plan_team', threeParts), call('app_set_meta', { name: 'Shop' }), say('Three agents are building the shop.'));
    for (const title of ['Orders', 'Customers', 'Reports']) {
        kit.play(part(title),
            together(call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name: `${title} by its agent` }))),
            fill(),
            call('app_set_action', { action: { kind: 'toast', message: `Saved in ${title}` } }),
            say(`Built ${title}.`));
    }
    const res = await kit.run(appId, 'Build a shop with orders, customers and reports');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.events.find((e) => e.event === 'error'), undefined, res.text);
    assert.ok(kit.flight.most >= 3, `three model calls were in flight at once (most: ${kit.flight.most})`);

    const app = await kit.app(appId);
    for (const title of ['Orders', 'Customers', 'Reports']) {
        assert.deepEqual(sectionNames(screenOf(app, title)).filter((n) => n.endsWith('by its agent')), [`${title} by its agent`], `${title} landed`);
    }
    assert.equal(app.definition.meta.name, 'Shop', 'the coordinator set what belongs to the whole app');
    assert.equal(Object.values(app.definition.actions).filter((a) => /^Saved in /.test(a.message)).length, 3, 'each agent\'s own action landed');

    const plan = res.events.find((e) => e.event === 'team_plan').data;
    assert.deepEqual(plan.agents.map((a) => a.title), ['Orders', 'Customers', 'Reports']);
    const activityRows = res.events.filter((e) => e.event === 'team_agent').map(e => e.data);
    const step = activityRows.find(row => row.activityStep?.name === 'app_add_components' && row.title === 'Orders');
    assert.deepEqual(step?.activityStep, { name: 'app_add_components', ok: true });
    assert.equal(step.arguments, undefined);
    assert.equal(step.result, undefined);
    const last = new Map(activityRows.map(row => [row.id, row]));
    assert.deepEqual([...last.values()].map((r) => r.state), ['done', 'done', 'done', 'done'], 'the coordinator and its three agents are done');
    const summary = res.events.find((e) => e.event === 'team_summary').data;
    assert.equal(summary.agents, 3);
    assert.equal(summary.finished, 3);
    assert.equal(summary.failed, 0);
    assert.equal(summary.checks.find((c) => c.id === 'validation').status, 'ok');
    assert.equal(res.events.find((e) => e.event === 'done').data.finalized, true);

    // A reload shows the run again: it is kept on the reply of the saved conversation.
    const session = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    const reply = session.body.snapshot.messages.at(-1);
    assert.equal(reply.role, 'assistant');
    assert.equal(reply.teamRun.agents.length, 4);
    assert.match(reply.content, /Three agents are building the shop\./);
    assert.match(reply.content, /Agents that worked on this: 3\. Finished: 3\./, 'the summary is in the saved reply, in the person\'s language');
    assert.match(reply.content, /The checks that ran passed\./);
    assert.match(reply.content, /No saved tests ran\./);

    // The cost of the run is read as one roll-up: a usage row per agent, all under the run's id.
    const db = require('../../../db');
    const usage = async () => (await db.run('SELECT agent_name, source, user_id, agent_type FROM ai_usage_log WHERE swarm_run_id = $1 ORDER BY agent_name', [summary.runId])).rows;
    for (let i = 0; i < 2000 && (await usage()).length < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const rows = await usage();
    assert.deepEqual(rows.map((r) => r.agent_name), ['App builder team: Coordinator', 'App builder team: Customers', 'App builder team: Orders', 'App builder team: Reports']);
    assert.ok(rows.every((r) => r.source === 'studio_app_builder_team' && r.agent_type === 'studio_app_builder' && r.user_id === OWNER.id), 'every agent\'s usage is the person\'s who started the run');
});

test('an agent whose model fails leaves its part as it was, and a part that waits for it never starts; the others land and the person is told', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Three agents.', parts: [
            { id: 'broken', title: 'Broken', brief: 'x', screens: [{ name: 'Broken' }] },
            { id: 'waiting', title: 'Waiting', brief: 'x', screens: [{ name: 'Waiting' }], after: ['broken'] },
            { id: 'fine', title: 'Fine', brief: 'x', screens: [{ name: 'Fine' }] },
        ],
    }), say('Three agents.'));
    kit.play(part('Broken'),
        call('app_add_section', (ctx) => ({ screenId: ctx.screen('Broken'), name: 'Broken half built' })),
        fill(),
        async () => { throw Object.assign(new Error('400 the model refused this request'), { status: 400 }); });
    kit.play(part('Waiting'), call('app_add_section', (ctx) => ({ screenId: ctx.screen('Waiting'), name: 'Waiting by its agent' })), fill(), say('Built.'));
    kit.play(part('Fine'), call('app_add_section', (ctx) => ({ screenId: ctx.screen('Fine'), name: 'Fine by its agent' })), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add the broken, waiting and fine parts');
    assert.equal(res.status, 200, res.text);

    const app = await kit.app(appId);
    assert.deepEqual(sectionNames(screenOf(app, 'Broken')), [], 'nothing of the failed agent was saved: its screen is not half built');
    assert.deepEqual(sectionNames(screenOf(app, 'Waiting')), [], 'the part that waited never started');
    assert.deepEqual(sectionNames(screenOf(app, 'Fine')), ['Fine by its agent'], 'the agent that had nothing to do with it landed');
    assert.equal(kit.seen.filter((s) => s.who === part('Waiting')).length, 0);

    const rows = new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.title, e.data]));
    assert.equal(rows.get('Broken').state, 'failed');
    // Why is a sentence by key with its values: the card says it in the person's language.
    assert.deepEqual(rows.get('Broken').error, { key: 'studio_team.why_model', vars: { code: 'model_rejected' } });
    assert.equal(rows.get('Waiting').state, 'skipped');
    assert.deepEqual(rows.get('Waiting').error, { key: 'studio_team.why_waits', vars: { agent: 'Broken' } });
    const summary = res.events.find((e) => e.event === 'team_summary').data;
    assert.deepEqual([summary.agents, summary.finished, summary.failed], [3, 1, 2]);
    const unfinished = summary.left.filter((item) => item['key'] === 'studio_team.left_agent_failed');
    assert.deepEqual(unfinished.map((item) => item.vars.agent), ['Broken', 'Waiting']);
    assert.deepEqual(unfinished[1].vars.reason, { key: 'studio_team.why_waits', vars: { agent: 'Broken' } });
    // The line the server writes into the chat says the same, as one sentence.
    assert.match(res.events.filter((e) => e.event === 'message').map((e) => e.data.content).join(''), /“Waiting” did not finish, so its part was left as it was: it waits for “Broken”, which did not finish/);
});

test('an agent that writes another agent\'s screen, the app\'s look or the data model is refused by name, and nothing of the call is kept', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Two agents.', parts: [
            { id: 'stock', title: 'Stock', brief: 'Stock levels.', screens: [{ name: 'Stock' }] },
            { id: 'suppliers', title: 'Suppliers', brief: 'The suppliers.', screens: [{ name: 'Suppliers' }] },
        ],
    }), say('Two agents.'));
    kit.play(part('Stock'),
        call('app_add_section', (ctx) => ({ screenId: ctx.otherScreen('Suppliers'), name: 'Stock was here' })),
        call('app_set_theme', { theme: { primary: '#ff0000' } }),
        call('app_upsert_table', { key: 'stock', name: 'Stock', fields: [{ key: 'sku', type: 'text' }] }),
        call('app_add_section', (ctx) => ({ screenId: ctx.screen('Stock'), name: 'Stock by its agent' })),
        fill(),
        say('Built Stock.'));
    kit.play(part('Suppliers'), call('app_add_section', (ctx) => ({ screenId: ctx.screen('Suppliers'), name: 'Suppliers by its agent' })), fill(), say('Built Suppliers.'));
    const res = await kit.run(appId, 'Add stock and suppliers');
    assert.equal(res.status, 200, res.text);

    const answers = kit.seen.filter((s) => s.who === part('Stock')).map(lastToolResult);
    assert.match(answers[1].error, /^Not applied: the screen "Suppliers" \(scr_\w+\) belongs to the agent "Suppliers", not to you\. Nothing of this call was kept\./, 'the refusal names the owner');
    assert.equal(answers[1].code, 'not_your_part');
    assert.equal(answers[2].error, 'app_set_theme is not available to you in this run.');
    assert.equal(answers[3].error, 'app_upsert_table is not available to you in this run.');
    assert.ok(answers[4].sectionId, 'its own screen takes the same call');

    const app = await kit.app(appId);
    assert.deepEqual(sectionNames(screenOf(app, 'Suppliers')), ['Suppliers by its agent'], 'the other agent\'s screen holds only its own work');
    assert.deepEqual(sectionNames(screenOf(app, 'Stock')), ['Stock by its agent'], 'the agent\'s own part still landed');
    const model = (await require('../../../stores/studioAppDataStore').getDataModel(appId, OWNER.id)).model;
    assert.ok(!model.tables.some((t) => t.key === 'stock'), 'no table was made');
    assert.notEqual(app.definition.theme?.primary, '#ff0000');

    // The refused write is a request: the owner of that screen hears of it in the round after the checks.
    const suppliersFix = kit.seen.find((s) => s.who === part('Suppliers') && s.text.includes('OTHER AGENTS ASKED THIS ABOUT YOUR PART'));
    assert.ok(suppliersFix, 'the owner of the screen is told what was asked of its part');
    assert.match(suppliersFix.text, /wanted to change screen:scr_/);
});

test('a screen a person changed while its agent was building keeps both: the agent\'s work is applied again on top', async () => {
    const { readDraft, saveParts } = require('../../../usecases/studioApps/saveParts.mts');
    const { defaultPartDeps } = require('../../../usecases/studioApps/partDeps.mts');
    let byHand = null;
    /** The person saves a section on the agent's screen, by the same save the editor uses. */
    const editByHand = async (ctx) => {
        const deps = defaultPartDeps();
        const draft = await readDraft(deps, appId);
        const key = `screen:${ctx.screen('Planning')}`;
        const screen = draft.definition.screens.find((s) => `screen:${s.id}` === key);
        const content = { ...screen, sections: [...(screen.sections || []), { id: 'sec_by_hand', name: 'By hand', children: [] }] };
        byHand = await saveParts(deps, await kit.app(appId), 'owner', OWNER.id, [{ part: key, baseRevision: draft.parts[key].revision, content }]);
    };
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One agent.', parts: [{ id: 'planning', title: 'Planning', brief: 'The planning board.', screens: [{ name: 'Planning' }] }] }), say('One agent.'));
    kit.play(part('Planning'),
        call('app_add_section', (ctx) => ({ screenId: ctx.screen('Planning'), name: 'Planning by its agent' })),
        fill(),
        async (onEvent, ctx) => { await editByHand(ctx); await say('Built Planning.')(onEvent); });
    const res = await kit.run(appId, 'Add a planning screen');
    assert.equal(res.status, 200, res.text);
    assert.equal(byHand.status, 200, JSON.stringify(byHand.body));

    const names = sectionNames(screenOf(await kit.app(appId), 'Planning'));
    assert.ok(names.includes('By hand'), `the person's change is kept: ${names.join()}`);
    assert.ok(names.includes('Planning by its agent'), `the agent's work is kept: ${names.join()}`);
    const rows = res.events.filter((e) => e.event === 'team_agent' && e.data.title === 'Planning');
    assert.equal(rows.at(-1).data.state, 'done');
});

test('an app that several agents are building takes no second run', async () => {
    const hold = gate();
    const ended = kit.untilReleased();
    kit.play(COORDINATOR, afterGate(hold.waiting, say('Nothing to do.')));
    const first = kit.run(appId, 'Take your time');
    // The first run holds the lease from before its stream opened.
    const { makeTeamRunLease } = require('../../../stores/studioApp/teamRunLease.mts');
    const { appDb, platformReady } = require('../../../stores/studioApp/platformStores.mts');
    const lease = makeTeamRunLease(appDb, { ready: platformReady });
    for (let i = 0; i < 2000 && !(await lease.holder(appId)); i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(await lease.holder(appId), 'the first run holds the app');
    const second = await kit.run(appId, 'Me too');
    assert.equal(second.status, 409, second.text);
    assert.equal(second.body.code, 'team_run_active');
    hold.open();
    assert.equal((await first).status, 200);
    await ended;
    assert.equal(await lease.holder(appId), null, 'the run gave the lease back');

    // A run whose process died never gives its lease back: once nobody kept it alive, the next run takes it.
    assert.equal(await lease.acquire(appId, 'team_died'), true);
    assert.equal(await lease.acquire(appId, 'team_next'), false, 'a lease that is kept alive is not taken');
    await appDb.query(`UPDATE studio_app_team_runs SET heartbeat_at = NOW() - INTERVAL '10 minutes' WHERE app_id = $1`, [appId]);
    assert.equal(await lease.holder(appId), null);
    assert.equal(await lease.acquire(appId, 'team_next'), true);
    assert.equal(await lease.heartbeat(appId, 'team_died'), false, 'the run that lost it learns so at its next heartbeat');
    assert.equal(await lease.heartbeat(appId, 'team_next'), true);
    await lease.release(appId, 'team_died');
    assert.equal(await lease.holder(appId), 'team_next', 'a run gives back only its own lease');
    await lease.release(appId, 'team_next');
});
