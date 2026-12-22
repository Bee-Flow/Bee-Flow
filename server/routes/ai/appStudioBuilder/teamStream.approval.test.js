'use strict';
/**
 * A team run over the real route (./teamStream.testkit.js): the plan that waits for the person's
 * start, and the model tier the agents work on.
 *
 *   - the request that plans ends with the plan waiting: nothing is written to the app, no agent
 *     is asked, the app's lease is given back, and a reload shows the plan again;
 *   - the start is a request of its own that runs the plan the server kept; a start that brings a
 *     plan of its own is refused, and so is one for a plan that is gone or no longer fits the app;
 *   - the person can have a waiting plan changed, a bounded number of times;
 *   - with approval off (the installation, or the organisation) the agents start at once;
 *   - the coordinator picks each agent's tier in its plan and keeps the person's own; a tier that
 *     cannot be used falls back to the person's and says so; the operator's tier overrides the
 *     coordinator's pick; every usage row has the model it ran on.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.approval.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, part, screenOf, sectionNames, lastToolResult, COORDINATOR, OWNER } = require('./teamStream.testkit');

const kit = useTeamKit();
let appId = '';
const SETTINGS = ['STUDIO_APP_TEAM_ALWAYS_APPROVE', 'STUDIO_APP_TEAM_REPLANS', 'STUDIO_APP_TEAM_AGENT_TIER'];

before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
after(() => kit.close());
beforeEach(() => {
    kit.reset();
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1';
    for (const name of SETTINGS) delete process.env[name];
    for (const tier of Object.keys(kit.tierModels)) if (!['auto', 'fast'].includes(tier)) delete kit.tierModels[tier];
    kit.tierModels.fast = 'scripted-light';
});

const onePart = (title, over = {}) => ({ id: title.toLowerCase(), title, brief: `The ${title} part.`, screens: [{ name: title }], ...over });
const planOf = (...titles) => ({ summary: `Agents build: ${titles.join(', ')}.`, contract: 'Orders live in the table orders.', parts: titles.map((t) => onePart(t)) });
const mark = (title) => call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name: `${title} by its agent` }));
const eventOf = (res, name) => res.events.find((e) => e.event === name)?.data;
const stored = async () => { const app = await kit.app(appId); return JSON.stringify([app.definition, app.definitionVersion]); };
const lease = () => {
    const { makeTeamRunLease } = require('../../../stores/studioApp/teamRunLease.mts');
    const { appDb, platformReady } = require('../../../stores/studioApp/platformStores.mts');
    return makeTeamRunLease(appDb, { ready: platformReady });
};
/** Plan `titles` and answer the id the plan waits under. */
async function planned(...titles) {
    kit.play(COORDINATOR, call('app_plan_team', planOf(...titles)), say('Here is the plan.'));
    const res = await kit.run(appId, `Add the parts ${titles.join(' and ')}`, { workMode: 'plan' });
    assert.equal(res.status, 200, res.text);
    return eventOf(res, 'done').teamPlan.planId;
}

test('the request that plans ends with the plan waiting: nothing is written, no agent is asked, the app is free again, and a reload shows the plan', async () => {
    const before = await stored();
    kit.play(COORDINATOR,
        call('app_plan_team', { ...planOf('Quotes', 'Leads'), parts: [onePart('Quotes'), onePart('Leads', { after: ['quotes'] })] }),
        call('app_set_meta', { name: 'Not yet' }),
        say('Two agents will build quotes and leads once you start the plan.'));
    kit.play(part('Quotes'), mark('Quotes'), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add the parts quotes and leads', { workMode: 'plan' });
    assert.equal(res.status, 200, res.text);

    const plan = eventOf(res, 'team_plan');
    assert.equal(plan.awaiting, true);
    assert.match(plan.planId, /^tplan_/);
    // What the person approves: the parts, who builds each, what waits for what, and so how many agents.
    assert.deepEqual(plan.agents.map((a) => [a.title, a.kind, a.screens, a.after]), [['Quotes', 'build', ['Quotes'], []], ['Leads', 'build', ['Leads'], ['build_quotes']]]);
    assert.deepEqual(eventOf(res, 'done'), { appId, finalized: false, team: null, teamPlan: { planId: plan.planId }, reviewQuestions: null });
    assert.equal(eventOf(res, 'team_summary'), undefined);
    assert.equal(res.events.some((e) => e.event === 'draft' || e.event === 'checkpoint'), false, 'no state of the app was saved or sent');

    assert.equal(await stored(), before, 'the app is exactly as it was');
    assert.equal(kit.seen.every((s) => s.who === COORDINATOR), true, 'no agent asked a model');
    assert.equal(lastToolResult(kit.seen[2]).code, 'plan_waits', 'after the plan the coordinator\'s own change is not made either');
    assert.equal(await lease().holder(appId), null, 'the app\'s lease was given back: a plan nobody starts blocks nothing');

    // A reload: the saved session has the plan, and the reply shows it waiting.
    const session = await kit.session(appId);
    assert.equal(session.teamPlan.planId, plan.planId);
    assert.equal(session.teamPlan.replans, 0);
    assert.deepEqual(session.teamPlan.plan.agents.map((a) => a.id), ['build_quotes', 'build_leads']);
    const reply = session.messages.at(-1);
    assert.equal(reply.teamRun.awaiting, plan.planId);
    assert.deepEqual(reply.teamRun.agents.map((a) => [a.title, a.state, a.after]), [['Coordinator', 'done', []], ['Quotes', 'waiting', []], ['Leads', 'waiting', ['build_quotes']]]);
    assert.match(reply.content, /once you start the plan/);
});

test('the start runs the plan the server kept; a start that brings its own plan, or names a plan that is gone, is refused', async () => {
    const planId = (await kit.session(appId)).teamPlan.planId;
    kit.play(part('Quotes'), mark('Quotes'), fill(), say('Built.'));
    kit.play(part('Leads'), mark('Leads'), fill(), say('Built.'));
    kit.play(part('Smuggled'), mark('Smuggled'), fill(), say('Built.'));

    // A client cannot hand the server a plan: the start takes the id of the kept plan and nothing else.
    const smuggled = await kit.start(appId, planId, { extra: { plan: planOf('Smuggled') } });
    assert.equal(smuggled.status, 400, smuggled.text);
    assert.match(smuggled.body.error, /The start of a plan does not take "plan"/);
    const unknown = await kit.start(appId, 'tplan_made_up');
    assert.equal(unknown.status, 409, unknown.text);
    assert.equal(unknown.body.code, 'team_plan_gone');
    assert.equal(kit.seen.length, 0, 'neither asked a model');

    const res = await kit.start(appId, planId, { context: { screenId: 'screen_from_plan_start', selectedNodeIds: ['node_from_plan_start'] } });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(eventOf(res, 'team_plan').agents.map((a) => a.title), ['Quotes', 'Leads'], 'the kept plan runs');
    assert.equal(eventOf(res, 'team_plan').awaiting, false);
    const app = await kit.app(appId);
    assert.deepEqual(sectionNames(screenOf(app, 'Quotes')), ['Quotes by its agent']);
    assert.deepEqual(sectionNames(screenOf(app, 'Leads')), ['Leads by its agent']);
    assert.equal(screenOf(app, 'Smuggled'), undefined);
    assert.equal(eventOf(res, 'team_summary').finished, 2);
    const startedCoordinator = kit.seen.find((s) => s.who === COORDINATOR);
    assert.doesNotMatch(startedCoordinator.text, /screen_from_plan_start|node_from_plan_start/, 'a start uses only the approved plan, not fresh editor context');
    assert.equal(eventOf(res, 'done').teamPlan, null);
    // The part that waits for another started on what that one saved, as the plan said.
    assert.ok(kit.seen.findIndex((s) => s.who === part('Leads')) > kit.seen.findLastIndex((s) => s.who === part('Quotes')));
    assert.match(kit.seen.find((s) => s.who !== part('Quotes') && s.who !== part('Leads')).text, /The person approved your plan, and it starts now/);

    const session = await kit.session(appId);
    assert.equal(session.teamPlan, undefined, 'a started plan waits no more');
    assert.deepEqual(session.messages.slice(-2).map((m) => [m.role, m.content.slice(0, 15)]), [['user', 'Start the plan.'], ['assistant', session.messages.at(-1).content.slice(0, 15)]]);
    assert.equal((await kit.start(appId, planId)).body.code, 'team_plan_gone', 'and cannot be started twice');
});

test('the person has a waiting plan changed: the new plan replaces it, and the changes are bounded', async () => {
    process.env.STUDIO_APP_TEAM_REPLANS = '1';
    const first = await planned('Alpha');
    kit.reset();
    kit.play(COORDINATOR, call('app_plan_team', planOf('Alpha', 'Beta')), say('Changed: Beta is in the plan now.'));
    const changed = await kit.run(appId, 'Also add the part Beta', { workMode: 'plan' });
    const second = eventOf(changed, 'done').teamPlan.planId;
    assert.notEqual(second, first);
    assert.match(kit.seen[0].text, /A PLAN OF THIS RUN WAITS FOR THE PERSON'S START[\s\S]*Agents build: Alpha\./, 'the coordinator reads the plan that waits');
    let session = await kit.session(appId);
    assert.deepEqual([session.teamPlan.planId, session.teamPlan.replans, session.teamPlan.plan.agents.length], [second, 1, 2]);
    assert.match(session.teamPlan.request, /Add the parts Alpha\nAlso add the part Beta/);
    assert.equal((await kit.start(appId, first)).body.code, 'team_plan_gone', 'the replaced plan cannot be started');

    // The limit is reached: another change is not made, and the plan that waits stays as it is.
    kit.reset();
    kit.play(COORDINATOR, call('app_plan_team', planOf('Alpha', 'Beta', 'Gamma')), say('The plan can be started as it is.'));
    const refused = await kit.run(appId, 'And the part Gamma', { workMode: 'plan' });
    assert.equal(lastToolResult(kit.seen[1]).code, 'replan_limit');
    assert.match(kit.seen[0].text, /The person had this plan changed as often as this installation allows/);
    assert.deepEqual(eventOf(refused, 'done').teamPlan, { planId: second });
    session = await kit.session(appId);
    assert.deepEqual([session.teamPlan.planId, session.teamPlan.replans, session.teamPlan.plan.agents.length], [second, 1, 2]);
});

test('a plan made for an app that changed since no longer starts, and says why', async () => {
    const planId = (await kit.session(appId)).teamPlan.planId;
    // The person adds a table by hand: the plan's parts and contract were written without it.
    const data = require('../../../stores/studioAppDataStore');
    const meta = await data.getDataModel(appId, OWNER.id);
    const model = { ...meta.model, tables: [...meta.model.tables, { id: 'tbl_late', key: 'late', name: 'Late', fields: [{ id: 'fld_late', key: 'note', type: 'text' }] }] };
    assert.ok((await data.saveDataModel(appId, OWNER.id, require('../../../appStudio/dataModel').canonicalizeDataModel(model).model, { expectedVersion: meta.modelVersion })).ok);
    const res = await kit.start(appId, planId);
    assert.equal(res.status, 409, res.text);
    assert.equal(res.body.code, 'team_plan_stale');
    assert.match(res.body.error, /The app changed since this plan was made/);
    assert.equal(kit.seen.length, 0);
});

test('the work mode decides: "Change it right away" starts at once, the modes that plan first wait, and "Just advise" takes no team', async () => {
    const runs = async (title, workMode) => {
        kit.reset();
        kit.play(COORDINATOR, call('app_plan_team', planOf(title)), say('One agent.'));
        kit.play(part(title), mark(title), fill(), say('Built.'));
        const res = await kit.run(appId, `Add the part ${title}`, { workMode });
        return { res, landed: res.status === 200 ? sectionNames(screenOf(await kit.app(appId), title)) : null };
    };
    const atOnce = await runs('Direct', 'build');
    assert.deepEqual(atOnce.landed, ['Direct by its agent']);
    assert.equal(eventOf(atOnce.res, 'team_plan').awaiting, false);
    assert.equal(eventOf(atOnce.res, 'done').teamPlan, null);
    assert.ok(!kit.seen[0].tools.includes('app_ask_questions'), 'and it asks nothing first');

    for (const mode of ['plan', 'describe', null]) {
        const waits = await runs(`Waits${mode ?? 'nomode'}`, mode);
        assert.deepEqual(waits.landed, [], `${mode}: nothing is built before the person's start`);
        assert.equal(eventOf(waits.res, 'team_plan').awaiting, true, String(mode));
    }
    assert.match(kit.seen[0].text, /it waits for the person: they start it, or ask you to change it/);

    const advise = await runs('Advise', 'discuss');
    assert.equal(advise.res.status, 400, advise.res.text);
    assert.match(advise.res.body.error, /Just advise \('discuss'\) takes no team/);
    assert.equal(kit.seen.length, 0);

    // The installation's floor: every plan waits, also in "Change it right away".
    process.env.STUDIO_APP_TEAM_ALWAYS_APPROVE = '1';
    const floored = await runs('Floored', 'build');
    assert.deepEqual(floored.landed, []);
    assert.equal(eventOf(floored.res, 'team_plan').awaiting, true);
});

test('in the modes that ask first the coordinator asks its questions on the assistant\'s card, once; the answer comes back and it plans', async () => {
    // A plan still waits from the test before. The assistant's own turn ends that wait: the plan was made for the app before it.
    assert.ok((await kit.session(appId)).teamPlan);
    assert.equal((await kit.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message: 'What is in this app?' } })).status, 200);
    assert.equal((await kit.session(appId)).teamPlan, undefined);
    kit.reset();
    const before = await stored();
    const questions = [{ prompt: 'Who uses the app?', options: ['Sales', 'Everyone'] }, { prompt: 'Which data does it hold?', options: ['Orders', 'Orders and stock'] }];
    // The model asks and plans in one breath: two calls in the same round.
    kit.play(COORDINATOR, async (onEvent) => {
        onEvent('tool_use', { id: 'q1', name: 'app_ask_questions', input: { questions } });
        onEvent('tool_use', { id: 'q2', name: 'app_plan_team', input: planOf('TooSoon') });
        onEvent('done', { prompt_tokens: 10, completion_tokens: 5 });
    });
    const asked = await kit.run(appId, 'Make something for the sales team', { workMode: 'describe' });
    assert.equal(asked.status, 200, asked.text);
    assert.ok(kit.seen[0].tools.includes('app_ask_questions'), 'the question card is on the coordinator\'s menu');
    assert.match(kit.seen[0].text, /BEFORE YOU PLAN:[^\n]*ask ALL your questions in ONE app_ask_questions call \(at most 4\)/);
    assert.match(kit.seen[0].text, /DESCRIBE IT: the person describes in their own words/);
    const card = eventOf(asked, 'review_questions').questions;
    assert.deepEqual(card.map((q) => [q.prompt, q.options]), questions.map((q) => [q.prompt, q.options]));
    assert.deepEqual(eventOf(asked, 'done').reviewQuestions.map((q) => q.prompt), questions.map((q) => q.prompt));
    assert.equal(eventOf(asked, 'done').teamPlan, null);
    assert.equal(eventOf(asked, 'team_plan'), undefined, 'a plan made in the same breath as the questions is not taken');
    const steps = asked.events.filter((e) => e.event === 'tool_call').map((e) => [e.data.name, e.data.ok]);
    assert.deepEqual(steps, [['app_ask_questions', true], ['app_plan_team', false]]);
    assert.equal(kit.seen.length, 1, 'the turn ends at the card: no further round');
    assert.equal(await stored(), before, 'nothing was written');
    assert.deepEqual((await kit.session(appId)).reviewQuestions.map((q) => q.prompt), questions.map((q) => q.prompt), 'a reload shows the card again');

    // The person answers the card: the coordinator is told, has no second round, and plans.
    kit.reset();
    kit.play(COORDINATOR, call('app_plan_team', planOf('Answered')), say('Here is the plan.'));
    const answered = await kit.run(appId, 'Q: Who uses the app?\nA: Sales\n\nQ: Which data does it hold?\nA: Orders', { workMode: 'describe' });
    assert.match(kit.seen[0].text, /The user answered the 2 questions you asked[^\n]*Call app_plan_team now/);
    assert.doesNotMatch(kit.seen[0].text, /app_propose_plan now/);
    assert.ok(!kit.seen[0].tools.includes('app_ask_questions'), 'its one round of questions is spent');
    assert.equal(eventOf(answered, 'team_plan').awaiting, true);
    assert.equal(eventOf(answered, 'done').reviewQuestions, null);
});

test('the coordinator picks each agent\'s tier and keeps the person\'s own; every usage row has the model it ran on', async () => {
    const tools = require('../../../appStudio/builderTools');
    const real = tools.applyToolCall;
    let looks = 0;
    // One failing data check, so the agent gets a fix round.
    tools.applyToolCall = async (name, args, draft) => (name !== 'app_dry_run' || (looks += 1) > 1 ? real(name, args, draft) : {
        ok: false, bindings: [], actions: Object.entries(draft.def.actions || {}).filter(([, a]) => a.message === 'Tiered').map(([actionId]) => ({ actionId, step: 'create_record', ok: false, errors: ['writes a field that does not exist'] })),
    });
    try {
        kit.play(COORDINATOR, call('app_plan_team', { ...planOf('Tiered'), parts: [onePart('Tiered', { tier: 'fast' })] }), say('One agent.'));
        kit.play(part('Tiered'), mark('Tiered'), fill(), call('app_set_action', { action: { kind: 'toast', message: 'Tiered' } }), say('Built.'), say('Fixed.'));
        const res = await kit.run(appId, 'Add the part Tiered');
        assert.equal(res.status, 200, res.text);
        assert.equal(eventOf(res, 'team_summary').rounds, 1);
        assert.equal(eventOf(res, 'team_started').agentTierMissing, null);
        assert.deepEqual(eventOf(res, 'team_plan').agents.map((a) => a.tier), ['fast'], 'the plan lists the tier the coordinator picked');
        const models = (who) => [...new Set(kit.seen.filter((s) => s.who === who).map((s) => s.model))];
        assert.deepEqual(models(COORDINATOR), ['scripted-model'], 'the coordinator keeps the person\'s tier');
        assert.deepEqual(models(part('Tiered')), ['scripted-light'], 'the agent works on the tier picked for it, in its fix round too');
        assert.equal(kit.seen.filter((s) => s.who === part('Tiered')).length, 5);
        assert.equal(eventOf(res, 'model_selected').modelId, 'scripted-model');
        const row = res.events.filter((e) => e.event === 'team_agent' && e.data.id === 'build_tiered').at(-1).data;
        assert.deepEqual([row.tier, row.tierMissing], ['fast', null]);

        const db = require('../../../db');
        const usage = async () => (await db.run('SELECT agent_name, model FROM ai_usage_log WHERE swarm_run_id = $1 ORDER BY agent_name, model', [eventOf(res, 'team_summary').runId])).rows;
        for (let i = 0; i < 2000 && (await usage()).length < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual((await usage()).map((r) => [r.agent_name, r.model]), [
            ['App builder team: Coordinator', 'scripted-model'], ['App builder team: Tiered', 'scripted-light'], ['App builder team: Tiered', 'scripted-light'],
        ]);
    } finally {
        tools.applyToolCall = real;
    }
});

test('a tier the coordinator picked that cannot be used here falls back to the person\'s tier, on the agent\'s row and the run\'s card; deep thinking is read under both its names', async () => {
    kit.play(COORDINATOR, call('app_plan_team', { ...planOf('Deep', 'Light'), parts: [onePart('Deep', { tier: 'deep_thinking' }), onePart('Light', { tier: 'fast' })] }), say('Two agents.'));
    kit.play(part('Deep'), mark('Deep'), fill(), say('Built.'));
    kit.play(part('Light'), mark('Light'), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add the parts Deep and Light');
    assert.equal(eventOf(res, 'team_summary').finished, 2);
    const model = (title) => kit.seen.find((s) => s.who === part(title)).model;
    assert.deepEqual([model('Deep'), model('Light')], ['scripted-model', 'scripted-light']);
    const rows = new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.id, e.data]));
    assert.deepEqual([rows.get('build_deep').tier, rows.get('build_deep').tierMissing], ['thinking', 'pro'], 'it works on the person\'s tier, and says which tier it could not have');
    assert.deepEqual([rows.get('build_light').tier, rows.get('build_light').tierMissing], ['fast', null]);
    assert.equal((await kit.session(appId)).messages.at(-1).teamRun.agentTierMissing, 'pro', 'the card says so after a reload too');
});

test('the operator\'s tier overrides the coordinator\'s pick; a tier that cannot be used falls back to the person\'s tier and says so; "same" is the person\'s tier', async () => {
    const runWith = async (tier, title, picked = undefined) => {
        kit.reset();
        if (tier === undefined) delete process.env.STUDIO_APP_TEAM_AGENT_TIER; else process.env.STUDIO_APP_TEAM_AGENT_TIER = tier;
        kit.play(COORDINATOR, call('app_plan_team', { ...planOf(title), parts: [onePart(title, picked ? { tier: picked } : {})] }), say('One agent.'));
        kit.play(part(title), mark(title), fill(), say('Built.'));
        const res = await kit.run(appId, `Add the part ${title}`);
        assert.equal(eventOf(res, 'team_summary').finished, 1);
        return { missing: eventOf(res, 'team_started').agentTierMissing, model: kit.seen.find((s) => s.who === part(title)).model, kept: (await kit.session(appId)).messages.at(-1).teamRun.agentTierMissing };
    };
    // A tier this installation does not have.
    assert.deepEqual(await runWith('economy', 'Nomodel', 'fast'), { missing: 'economy', model: 'scripted-model', kept: 'economy' });
    // A tier that exists but has no model of its own: the installation's default model is not that tier.
    kit.tierModels.bare = null;
    assert.deepEqual(await runWith('bare', 'Baremodel'), { missing: 'bare', model: 'scripted-model', kept: 'bare' });
    // The person's tier on purpose, whatever the coordinator picked: nothing is missing.
    assert.deepEqual(await runWith('same', 'Samemodel', 'fast'), { missing: null, model: 'scripted-model', kept: null });
    // Unset or empty: the coordinator's pick (none here: thinking, the person's own).
    assert.deepEqual(await runWith('', 'Emptymodel'), { missing: null, model: 'scripted-model', kept: null });
    assert.deepEqual(await runWith(undefined, 'Unsetmodel', 'fast'), { missing: null, model: 'scripted-light', kept: null });
    // Another tier the installation has, over the coordinator's pick.
    kit.tierModels.writer = 'scripted-writer';
    assert.deepEqual(await runWith('writer', 'Writermodel', 'fast'), { missing: null, model: 'scripted-writer', kept: null });
});
