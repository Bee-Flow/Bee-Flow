'use strict';
/**
 * A team run over the real route (./teamStream.testkit.js): what reaches the app and the editor,
 * and what does not, when a run is stopped, loses the app, or meets a limit.
 *
 *   - a landed part goes to the editor with its landing, named by its agent, before the checks;
 *   - a run that lost the app writes nothing more and checks nothing more; a person who left
 *     before the stream opened starts no run;
 *   - the limits are hard: the ceiling on agents (down to one agent that does everything) and
 *     the ceiling on tokens (the rounds in flight end too);
 *   - the app's card follows a name the coordinator set;
 *   - while a run holds the app the assistant's own turn is refused, and the run adds its lines
 *     to the conversation as it is stored at its end;
 *   - the data model agent fixes alone and first, what it renamed reaches the other agents, and
 *     what an agent that did not finish left in the app is said or put back.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.landing.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, after: afterGate, untilStopped, gate, part, screenOf, sectionNames, COORDINATOR, OWNER } = require('./teamStream.testkit');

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
const mark = (title, name = `${title} by its agent`) => call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name }));
const summaryOf = (res) => res.events.find((e) => e.event === 'team_summary').data;
const rowsOf = (res) => new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.id, e.data]));
const dataModel = async () => (await require('../../../stores/studioAppDataStore').getDataModel(appId, OWNER.id)).model;
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** Wait until `seen()` is true, a bounded number of turns of the event loop. */
async function until(seen) {
    for (let i = 0; i < 5000 && !(await seen()); i += 1) await tick();
}
const keptRun = async () => (await kit.session(appId)).messages.at(-1).teamRun;

test('a landed part reaches the editor with its landing: named by its agent, while another agent still works, and before the checks', async () => {
    const quickIsStored = gate();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Two agents.', parts: [onePart('Quick'), onePart('Slow')] }), say('Two agents.'));
    kit.play(part('Quick'), mark('Quick'), fill(), say('Built Quick.'));
    kit.play(part('Slow'), mark('Slow'), fill(), afterGate(quickIsStored.waiting, say('Built Slow.')));
    const running = kit.run(appId, 'Add a quick part and a slow part');
    await until(async () => sectionNames(screenOf(await kit.app(appId), 'Quick')).length > 0);
    quickIsStored.open();
    const res = await running;
    assert.equal(res.status, 200, res.text);

    const at = (is) => res.events.findIndex(is);
    const landed = at((e) => e.event === 'draft' && e.data.landed === 'build_quick');
    assert.ok(landed >= 0, 'the landing sent the app to the editor, with the agent that landed');
    assert.deepEqual(sectionNames(screenOf(res.events[landed].data, 'Quick')), ['Quick by its agent'], 'it is the app with the landed part in it');
    assert.ok(landed < at((e) => e.event === 'team_agent' && e.data.id === 'build_slow' && e.data.state === 'saving'), 'while the other agent was still at work');
    assert.ok(landed < at((e) => e.event === 'team_agent' && e.data.id === 'build_quick' && e.data.state === 'done'), 'before its own row says done');
    assert.ok(landed < at((e) => e.event === 'team_checks'), 'and before the checks of the whole app');
    const drafts = res.events.filter((e) => e.event === 'draft');
    assert.ok(drafts.length >= 3 && drafts.every((e) => typeof e.data.landed === 'string' && e.data.landed), 'every saved state of a run names who landed it');
    // The last one is the app as the run left it: after `done` the editor has nothing to fetch.
    assert.deepEqual(drafts.at(-1).data.definition, JSON.parse(JSON.stringify((await kit.app(appId)).definition)));
});

test('a run that lost the app to another run lands nothing more and checks nothing more', async () => {
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Late')] }), say('One agent.'));
    // The agent's work is finished, but while it worked another run took the app.
    kit.play(part('Late'), mark('Late'), fill(), async (onEvent) => { kit.lease.lost = true; await say('Built Late.')(onEvent); });
    const res = await kit.run(appId, 'Add the late part');
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(sectionNames(screenOf(await kit.app(appId), 'Late')), [], 'the finished part was not saved under the other run');
    assert.equal(rowsOf(res).get('build_late').state, 'stopped');
    assert.equal(res.events.some((e) => e.event === 'team_checks'), false, 'no check ran: a check runs tests and counts rows');
    assert.equal(summaryOf(res).stopped, 'person');
    assert.equal(summaryOf(res).finalized, false);
});

test('a person who left before the stream opened starts no run, and the app is free again', async () => {
    const atLease = gate();
    kit.lease.beforeAcquire = atLease.waiting;
    const ended = kit.untilReleased();
    kit.play(COORDINATOR, call('app_add_screen', { name: 'Unseen' }), say('Added it.'));
    const stop = new AbortController();
    const running = kit.run(appId, 'Add an empty part called Unseen', { signal: stop.signal }).catch((e) => e);
    // The request is being prepared (it waits for the app's lease) when the person closes the page.
    for (let i = 0; i < 200; i += 1) await tick();
    stop.abort();
    await running;
    await new Promise((resolve) => setTimeout(resolve, 100));
    atLease.open();
    await ended;
    assert.equal(kit.seen.length, 0, 'no model was asked');
    assert.equal(screenOf(await kit.app(appId), 'Unseen'), undefined);
    // The app is free: the next run starts.
    kit.reset();
    kit.play(COORDINATOR, say('Nothing to do.'));
    assert.equal((await kit.run(appId, 'What is in this app?')).status, 200);
});

test('the ceiling on agents is hard: with one agent allowed, one agent makes the data model and builds every part, one piece after the other', async () => {
    process.env.STUDIO_APP_TEAM_MAX_AGENTS = '1';
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Tickets.', data: { brief: 'A table tickets with a text field subject.' }, parts: [onePart('Desk'), onePart('Archive')],
    }), say('One agent.'));
    kit.play(part('Data model'), call('app_upsert_table', { key: 'tickets', name: 'Tickets', fields: [{ key: 'subject', type: 'text' }] }), say('Made the table.'));
    kit.play(part('Desk, Archive'), mark('Desk'), fill(), mark('Archive'), fill(), say('Built both.'));
    const res = await kit.run(appId, 'Build a ticket desk with an archive');
    assert.equal(res.status, 200, res.text);
    const plan = res.events.find((e) => e.event === 'team_plan').data;
    assert.deepEqual(plan.agents.map((a) => [a.id, a.screens, a.after]), [['data', ['Desk', 'Archive'], []]], 'the plan lists one agent, with every screen it builds');
    assert.equal(kit.flight.most, 1, 'one model call at a time');
    assert.ok((await dataModel()).tables.some((t) => t.id && t.name === 'Tickets'), 'the table was made');
    const app = await kit.app(appId);
    for (const title of ['Desk', 'Archive']) assert.deepEqual(sectionNames(screenOf(app, title)), [`${title} by its agent`]);
    const summary = summaryOf(res);
    assert.deepEqual([summary.agents, summary.finished, summary.failed], [1, 1, 0]);
    const rows = [...rowsOf(res).values()].filter((r) => r.id !== 'coordinator');
    assert.deepEqual(rows.map((r) => [r.id, r.kind, r.title, r.state]), [['data', 'build', 'Desk, Archive', 'done']], 'its row ends on its last piece of work');
    // Between its pieces of work the agent was at work, never done.
    const states = res.events.filter((e) => e.event === 'team_agent' && e.data.id === 'data').map((e) => e.data.state);
    assert.equal(states.filter((s) => s === 'done').length, 1);
});

test('at the token ceiling the rounds in flight end too, not only the agent that reached it', async () => {
    // Every scripted round counts 15 tokens: the coordinator uses 30, the spender's third round passes 70.
    process.env.STUDIO_APP_TEAM_MAX_TOKENS = '70';
    const waiterAsked = gate();
    let waiterEndedBy = null;
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Two.', parts: [onePart('Spender'), onePart('Waiter')] }), say('Two agents.'));
    kit.play(part('Waiter'), async (_onEvent, ctx) => {
        waiterAsked.open();
        waiterEndedBy = await new Promise((resolve) => {
            ctx.signal?.addEventListener('abort', () => resolve('the ceiling'), { once: true });
            setTimeout(() => resolve('nothing'), 4000).unref();
        });
        throw Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
    });
    kit.play(part('Spender'), afterGate(waiterAsked.waiting, mark('Spender'), fill()), mark('Spender', 'More'), fill(), say('Built.'));
    const res = await kit.run(appId, 'Add a spender part and a waiter part');
    assert.equal(res.status, 200, res.text);
    assert.equal(waiterEndedBy, 'the ceiling', 'the model call that was in flight was ended');
    assert.equal(summaryOf(res).stopped, 'budget');
    assert.deepEqual([rowsOf(res).get('build_waiter').state, sectionNames(screenOf(await kit.app(appId), 'Waiter'))], ['stopped', []]);
});

test('the app\'s card follows the name the coordinator set, also when the run never gets to finish the app', async () => {
    const idleAtWork = gate();
    const ended = kit.untilReleased();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Idle')] }), call('app_set_meta', { name: 'Renamed by the team', description: 'What the team built.' }), say('One agent.'));
    kit.play(part('Idle'), untilStopped(idleAtWork.open));
    const stop = new AbortController();
    const running = kit.run(appId, 'Call this app Renamed by the team and add an idle part', { signal: stop.signal }).catch((e) => e);
    await idleAtWork.waiting;
    // The coordinator's own work has landed; the person stops the run before anything finishes the app.
    stop.abort();
    await running;
    await ended;
    const app = await kit.app(appId);
    assert.equal(app.definition.meta.name, 'Renamed by the team');
    assert.deepEqual([app.name, app.description], ['Renamed by the team', 'What the team built.'], 'the card in the list of apps says the same');
    assert.equal((await keptRun()).result.finalized, false);
});

test('while a run holds the app the assistant\'s own turn is refused, and the run adds its lines to the conversation as it is stored at its end', async () => {
    const store = require('../../../stores/studioAppStore');
    const agentAtWork = gate();
    const goOn = gate();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One.', parts: [onePart('Held')] }), say('One agent.'));
    kit.play(part('Held'), async (onEvent, ctx) => { agentAtWork.open(); await goOn.waiting; await mark('Held')(onEvent, ctx); }, fill(), say('Built Held.'));
    const running = kit.run(appId, 'Add the held part');
    await agentAtWork.waiting;

    const turn = await kit.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message: 'Rename the first button' } });
    assert.equal(turn.status, 409, turn.text);
    assert.equal(turn.body.code, 'team_run_active');
    assert.match(turn.body.error, /Several agents are building this app right now/);
    assert.equal(kit.seen.some((s) => s.text.includes('Rename the first button')), false, 'no model was asked for it');

    // A turn that was already in flight when the run began saves its lines while the run works.
    const stored = await store.getBuilderSession(appId, OWNER.id);
    const meanwhile = [...(stored?.messages || []), { role: 'user', content: 'Saved while the run worked' }, { role: 'assistant', content: 'Answered while the run worked.' }];
    await store.setBuilderSession(appId, OWNER.id, { ...(stored || { sessionId: 'as_meanwhile', appId }), messages: meanwhile });
    goOn.open();
    const res = await running;
    assert.equal(res.status, 200, res.text);

    const lines = (await kit.session(appId)).messages.map((m) => [m.role, m.content.split('\n')[0]]);
    const at = lines.findIndex(([, content]) => content === 'Saved while the run worked');
    assert.ok(at >= 0, 'the line saved meanwhile is kept');
    assert.deepEqual(lines.slice(at, at + 3).map(([role, content]) => [role, content]), [
        ['user', 'Saved while the run worked'], ['assistant', 'Answered while the run worked.'], ['user', 'Add the held part'],
    ], 'and the run\'s own lines come after it');
    assert.equal((await keptRun()).result.finished, 1);
    // The run has ended: the assistant's own turn works again.
    kit.reset();
    assert.equal((await kit.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body: { appId, message: 'What is in this app?' } })).status, 200);
});
