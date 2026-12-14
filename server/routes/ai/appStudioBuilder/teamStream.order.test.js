'use strict';
/**
 * A team run over the real route (./teamStream.testkit.js): the order the agents work in, stopping
 * a run, its limits, and a run a builder of the app starts.
 *
 *   - the data model is finished before any other agent starts, and a part that waits for another
 *     starts on what that one saved;
 *   - a stopped run keeps the finished part, leaves the unfinished one as it was, and the app is valid;
 *   - the limits hold: agents at the same moment, agents per run, tokens per run, rounds of fixes
 *     (and a round that changes nothing ends the rounds, also without a limit);
 *   - a builder's run saves what a builder may change and leaves the owner's change waiting for the owner,
 *     also a control that lets more people run the owner's automation (appStudio/ownerReach.mts).
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.order.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, untilStopped, gate, part, screenOf, sectionNames, lastToolResult, COORDINATOR, OWNER, BUILDER } = require('./teamStream.testkit');

const kit = useTeamKit();
let appId = '';
const LIMITS = ['STUDIO_APP_TEAM_PARALLEL', 'STUDIO_APP_TEAM_MAX_AGENTS', 'STUDIO_APP_TEAM_FIX_ROUNDS', 'STUDIO_APP_TEAM_MAX_TOKENS'];

before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
after(() => kit.close());
beforeEach(() => {
    kit.reset();
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1';
    for (const name of LIMITS) delete process.env[name];
});

const onePart = (title) => ({ id: title.toLowerCase(), title, brief: `The ${title} screen.`, screens: [{ name: title }] });
const mark = (title) => call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name: `${title} by its agent` }));
const summaryOf = (res) => res.events.find((e) => e.event === 'team_summary').data;
const rowsOf = (res) => new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.title, e.data]));
const dataModel = async () => (await require('../../../stores/studioAppDataStore').getDataModel(appId, OWNER.id)).model;

test('the data model is finished before the other agents start, and a part that waits for another starts on what that one saved', async () => {
    const order = { tableWhenBuildersStart: null, buildersSeenWhileDataWorked: null, listWhenDetailStarts: null };
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Invoices: a table, a list and a detail screen.',
        contract: 'Invoices live in the table invoices with the field number.',
        data: { brief: 'A table invoices with a text field number.' },
        parts: [onePart('Invoices'), { ...onePart('Detail'), after: ['invoices'] }],
    }), say('Three agents.'));
    kit.play(part('Data model'),
        call('app_upsert_table', { key: 'invoices', name: 'Invoices', fields: [{ key: 'number', type: 'text' }] }),
        async (onEvent) => {
            order.buildersSeenWhileDataWorked = kit.seen.filter((s) => s.who === part('Invoices') || s.who === part('Detail')).length;
            await say('Made the table.')(onEvent);
        });
    kit.play(part('Invoices'), async (onEvent, ctx) => {
        order.tableWhenBuildersStart = (await dataModel()).tables.some((t) => t.key === 'invoices');
        await mark('Invoices')(onEvent, ctx);
    }, fill(), say('Built the list.'));
    kit.play(part('Detail'), async (onEvent, ctx) => {
        order.listWhenDetailStarts = sectionNames(screenOf(await kit.app(appId), 'Invoices'));
        await mark('Detail')(onEvent, ctx);
    }, fill(), say('Built the detail.'));
    const res = await kit.run(appId, 'Build invoicing');
    assert.equal(res.status, 200, res.text);

    assert.equal(order.buildersSeenWhileDataWorked, 0, 'no screen agent asked its model while the data model was being made');
    assert.equal(order.tableWhenBuildersStart, true, 'the table was stored when the first screen agent started');
    assert.match(kit.seen.find((s) => s.who === part('Invoices')).text, /invoices/, 'and that agent reads it in its draft state');
    assert.deepEqual(order.listWhenDetailStarts, ['Invoices by its agent'], 'the part that waits started after the other one was saved');
    assert.deepEqual(res.events.find((e) => e.event === 'team_plan').data.agents.map((a) => [a.id, a.after]), [
        ['data', []], ['build_invoices', ['data']], ['build_detail', ['data', 'build_invoices']],
    ]);
    assert.equal(summaryOf(res).finished, 3);
});

test('a stopped run keeps the finished part, leaves the unfinished one as it was, and the app is valid', async () => {
    const slowIsWaiting = gate();
    const ended = kit.untilReleased();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Two agents.', parts: [onePart('Ready'), onePart('Slow')] }), call('app_set_meta', { name: 'Stopped halfway' }), say('Two agents.'));
    kit.play(part('Ready'), mark('Ready'), fill(), say('Built Ready.'));
    // Slow has built half of its screen in its own draft and is asking its model for the rest.
    kit.play(part('Slow'), mark('Slow'), fill(), untilStopped(slowIsWaiting.open));
    const stop = new AbortController();
    const running = kit.run(appId, 'Add a ready part and a slow part', { signal: stop.signal }).catch((e) => e);
    await Promise.race([slowIsWaiting.waiting, running.then((r) => { throw new Error(`the run ended before the slow agent was at work: ${r.text ?? r}`); })]);
    for (let i = 0; i < 5000 && !sectionNames(screenOf(await kit.app(appId), 'Ready')).length; i += 1) await new Promise((resolve) => setImmediate(resolve));
    // The person stops: the stream closes while one agent is still at work.
    stop.abort();
    await running;
    await ended;

    const app = await kit.app(appId);
    assert.deepEqual(sectionNames(screenOf(app, 'Ready')), ['Ready by its agent'], 'the finished part stays');
    assert.deepEqual(sectionNames(screenOf(app, 'Slow')), [], 'the unfinished part is as the run made it: an empty screen, not half built');
    const { validateAppDefinition } = require('../../../appStudio/validate');
    assert.deepEqual(validateAppDefinition(app.definition, { dataModel: await dataModel() }).errors, [], 'the app is valid');

    const session = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    const kept = session.body.snapshot.messages.at(-1).teamRun;
    assert.equal(kept.result.stopped, 'person');
    assert.deepEqual(kept.agents.map((a) => [a.title, a.state]), [['Coordinator', 'done'], ['Ready', 'done'], ['Slow', 'stopped']]);
    assert.equal(kept.result.finalized, false);
});

test('no more agents work at the same moment than the limit allows', async () => {
    process.env.STUDIO_APP_TEAM_PARALLEL = '1';
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Three.', parts: [onePart('Uno'), onePart('Due'), onePart('Tre')] }), say('Three.'));
    for (const title of ['Uno', 'Due', 'Tre']) kit.play(part(title), mark(title), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add uno, due and tre');
    assert.equal(summaryOf(res).finished, 3);
    assert.equal(kit.flight.most, 1, 'one model call at a time');
});

test('a plan with more parts than the run may have agents folds the rest into the last agent', async () => {
    process.env.STUDIO_APP_TEAM_MAX_AGENTS = '2';
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Three parts.', parts: [onePart('Alpha'), onePart('Beta'), onePart('Gamma')] }), say('Two agents.'));
    kit.play(part('Alpha'), mark('Alpha'), fill(), say('Built.'));
    kit.play(part('Beta, Gamma'), mark('Beta'), fill(), mark('Gamma'), fill(), say('Built both.'));
    const res = await kit.run(appId, 'Add alpha, beta and gamma');
    assert.deepEqual(res.events.find((e) => e.event === 'team_plan').data.agents.map((a) => [a.title, a.screens]), [['Alpha', ['Alpha']], ['Beta, Gamma', ['Beta', 'Gamma']]]);
    const app = await kit.app(appId);
    for (const title of ['Alpha', 'Beta', 'Gamma']) assert.deepEqual(sectionNames(screenOf(app, title)), [`${title} by its agent`], `no asked screen is dropped: ${title}`);
    assert.equal(summaryOf(res).agents, 2);
});

test('a run that reaches its token ceiling stops: nothing unfinished is saved, and the person is told why', async () => {
    // Every scripted model round counts 15 tokens: the third round of the coordinator passes 40.
    process.env.STUDIO_APP_TEAM_MAX_TOKENS = '40';
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Never')] }), call('app_set_meta', { name: 'Too expensive' }), call('app_set_theme', { theme: { primary: '#123456' } }), say('One agent.'));
    kit.play(part('Never'), mark('Never'), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add the never part');
    assert.equal(res.status, 200, res.text);
    assert.ok(res.events.some((e) => e.event === 'team_plan'), 'the plan was accepted before the ceiling');
    const summary = summaryOf(res);
    assert.equal(summary.stopped, 'budget');
    assert.ok(summary.tokens >= 40 && summary.tokens <= 60, `the run stopped at its ceiling: ${summary.tokens}`);
    assert.equal(kit.seen.filter((s) => s.who === part('Never')).length, 0, 'no agent started after the ceiling');
    const app = await kit.app(appId);
    assert.equal(screenOf(app, 'Never'), undefined, 'the plan\'s screen was never saved');
    assert.notEqual(app.definition.meta.name, 'Too expensive');
    assert.match(res.events.filter((e) => e.event === 'message').map((e) => e.data.content).join(''), /The run reached its limit on this installation and stopped\./);
    assert.deepEqual([...rowsOf(res).values()].map((r) => [r.title, r.state]), [['Coordinator', 'stopped'], ['Never', 'stopped']]);
});

test('a failed check goes back to the agent that owns the failing part, for the rounds the limit allows; a round that changes nothing ends them', async () => {
    const tools = require('../../../appStudio/builderTools');
    const real = tools.applyToolCall;
    let attempt = 0;
    let changing = true;
    // The data check of the whole app reports every action of the run's agent as failing.
    tools.applyToolCall = async (name, args, draft) => (name !== 'app_dry_run' ? real(name, args, draft) : {
        ok: false, bindings: [],
        actions: Object.entries(draft.def.actions || {}).filter(([, a]) => /^Checked/.test(a.message || '')).map(([actionId]) => ({
            actionId, step: 'create_record', ok: false, errors: [`writes a field that does not exist${changing ? ` (look ${attempt += 1})` : ''}`],
        })),
    });
    const fixes = (title) => kit.seen.filter((s) => s.who === part(title) && s.text.includes('THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART'));
    try {
        process.env.STUDIO_APP_TEAM_FIX_ROUNDS = '1';
        kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Checked')] }), say('One agent.'));
        kit.play(part('Checked'), mark('Checked'), fill(), call('app_set_action', { action: { kind: 'toast', message: 'Checked once' } }), say('Built.'), say('Looked at it.'), say('Looked again.'));
        const res = await kit.run(appId, 'Add the checked part with its action');
        const summary = summaryOf(res);
        assert.equal(summary.rounds, 1, 'one round of fixes, as the limit says');
        assert.equal(fixes('Checked').length, 1);
        assert.match(fixes('Checked')[0].text, /\[dry_run\] The create_record step of action act_\w+: writes a field that does not exist/, 'the agent reads the failure in its own part');
        assert.equal(summary.checks.find((c) => c.id === 'dry_run').status, 'failed');
        assert.ok(summary.left.some((l) => l.key === 'studio_team.left_checks'), 'what is still open is told');

        // No limit on the rounds: the same failure twice ends them anyway.
        kit.reset();
        process.env.STUDIO_APP_TEAM_FIX_ROUNDS = '0';
        changing = false;
        kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Stuck')] }), say('One agent.'));
        kit.play(part('Stuck'), mark('Stuck'), fill(), call('app_set_action', { action: { kind: 'toast', message: 'Checked again' } }), say('Built.'));
        const again = await kit.run(appId, 'Add the stuck part with its action');
        assert.equal(summaryOf(again).rounds, 1, 'the round that changed nothing was the last');
    } finally {
        tools.applyToolCall = real;
    }
});

test('a builder\'s run builds with a builder\'s rights: its screen is saved, the owner\'s change waits for the owner, tests are left to the owner', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'One agent, and tests.', parts: [onePart('Pipeline')], tests: { brief: 'Test the save action.' },
    }), say('One agent.'));
    kit.play(part('Pipeline'),
        mark('Pipeline'), fill(),
        call('app_set_action', { action: { kind: 'run_automation', automationId: 'auto_owner' } }),
        call('app_set_roles', { roles: [{ key: 'sales', label: 'Sales' }] }),
        say('Built the pipeline.'));
    const res = await kit.run(appId, 'Add a pipeline screen that starts the owner flow', { user: BUILDER });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.events.find((e) => e.event === 'error'), undefined, res.text);

    const app = await kit.app(appId);
    assert.deepEqual(sectionNames(screenOf(app, 'Pipeline')), ['Pipeline by its agent'], 'what a builder may change is saved');
    assert.ok(!Object.values(app.definition.actions).some((a) => a.kind === 'run_automation'), 'the action that runs the owner\'s automation is not in the app yet');
    const waiting = await kit.studio('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER });
    const held = waiting.body.changes.filter((c) => c.createdBy === BUILDER.id && c.part.startsWith('action:'));
    assert.equal(held.length, 1, JSON.stringify(waiting.body.changes));
    assert.equal(held[0].content.kind, 'run_automation', 'it waits for the owner as the builder\'s change');
    assert.equal(lastToolResult(kit.seen.filter((s) => s.who === part('Pipeline'))[4]).error, 'app_set_roles is not available to you in this run.');
    assert.deepEqual((await dataModel()).roles, [], 'no role was made');

    const summary = summaryOf(res);
    assert.equal(summary.waitsForOwner, 1);
    assert.ok(summary.left.some((l) => l.key === 'studio_team.left_tests_owner'), 'the tests part is left to the owner, and said');
    assert.deepEqual(res.events.find((e) => e.event === 'team_plan').data.agents.map((a) => a.kind), ['build']);
    assert.match(res.events.filter((e) => e.event === 'message').map((e) => e.data.content).join(''), /This change waits for the owner of the app/);
    assert.equal(res.events.some((e) => e.event === 'checkpoint'), false, 'a builder\'s run writes no version of the owner\'s app');

    // The builder's conversation is their own; the run is on its last reply.
    const mine = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: BUILDER });
    assert.equal(mine.body.snapshot.messages.at(-1).teamRun.result.waitsForOwner, 1);
    const owners = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    assert.ok(!(owners.body.snapshot?.messages || []).some((m) => /pipeline screen that starts the owner flow/.test(m.content)), 'the owner\'s conversation is untouched');
});

test('a builder\'s run that puts a button on the owner\'s automation lands nothing of it: the screen waits for the owner, the stored app runs nothing new', async () => {
    // The owner has an action that runs their automation, wired to nothing yet.
    const actionId = 'act_ownflow';
    const content = { kind: 'sequence', name: 'Start the owner flow', steps: [{ id: 's1', kind: 'run_automation', automationId: 'auto_owner' }] };
    const stored = await kit.studio('PUT', `/api/studio-apps/${appId}/draft`, { user: OWNER, body: { saves: [{ part: `action:${actionId}`, baseRevision: 0, content }] } });
    assert.equal(stored.status, 200, stored.text);
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One agent.', parts: [onePart('Launch')] }), say('One agent.'));
    const lastId = (text, prefix) => [...text.matchAll(new RegExp(`${prefix}_[A-Za-z0-9_]+`, 'g'))].at(-1)?.[0];
    kit.play(part('Launch'),
        mark('Launch'), fill(),
        call('app_add_components', (ctx) => ({ parentId: lastId(ctx.text, 'sec'), components: [{ type: 'button', props: { label: 'Start' } }] })),
        call('app_bind_action', (ctx) => ({ nodeId: lastId(ctx.text, 'cmp'), event: 'onClick', actionId })),
        say('Put the start button on Launch.'));
    const res = await kit.run(appId, 'Add a launch screen with a button that starts the owner flow', { user: BUILDER });
    assert.equal(res.status, 200, res.text);

    // The owner's credential reaches no one new: the stored app has no control that runs the action.
    const app = await kit.app(appId);
    assert.ok(!JSON.stringify(app.definition.screens).includes(actionId), 'no stored screen runs the owner\'s action');
    const waiting = await kit.studio('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER });
    const held = waiting.body.changes.filter((c) => c.createdBy === BUILDER.id && c.part.startsWith('screen:') && JSON.stringify(c.content).includes(actionId));
    assert.equal(held.length, 1, JSON.stringify(waiting.body.changes.map((c) => c.part)));
    assert.match(held[0].reasons.join(' '), /lets more people run the action/);
    assert.equal(summaryOf(res).waitsForOwner >= 1, true);
});

test('the coordinator makes a small change itself: no plan, no agents, the change is saved and checked', async () => {
    kit.play(COORDINATOR, call('app_add_screen', { name: 'Small' }), say('Added the screen myself.'));
    const res = await kit.run(appId, 'Add an empty part called Small');
    assert.equal(res.events.find((e) => e.event === 'team_plan'), undefined);
    assert.ok(screenOf(await kit.app(appId), 'Small'), 'the coordinator\'s own change landed');
    const summary = summaryOf(res);
    assert.equal(summary.agents, 0);
    assert.equal(summary.checks.find((c) => c.id === 'validation').status, 'ok');
    assert.equal(kit.seen.every((s) => s.who === COORDINATOR), true, 'only the coordinator asked a model');
});
