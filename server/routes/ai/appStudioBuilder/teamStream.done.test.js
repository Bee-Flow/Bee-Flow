'use strict';
/**
 * A team run over the real route (./teamStream.testkit.js): an agent that says it is finished is
 * held against what its part was given (usecases/ai/appStudioBuilder/team/assignment.mts).
 *
 *   - screen agents that end without putting anything on their screens are not done: each gets one
 *     more round that names its empty screen; when they still do nothing they end as not finished,
 *     the person reads per screen what is missing, and the check "Planned screens" fails;
 *   - an agent that builds its screen in that one more round is done, and the check passes.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.done.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, part, screenOf, COORDINATOR, OWNER } = require('./teamStream.testkit');

const kit = useTeamKit();
let appId = '';

before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
after(() => kit.close());
beforeEach(() => { kit.reset(); process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1'; });

const ONE_MORE_ROUND = 'You said your part is finished';
const summaryOf = (res) => res.events.find((e) => e.event === 'team_summary').data;
const rowsOf = (res) => new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.id, e.data]));
const roundsOf = (title) => kit.seen.filter((s) => s.who === part(title));
const mark = (title) => call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name: `${title} by its agent` }));

test('screen agents that end without building their screens are not done: one more round, then not finished, the empty screens are left for the person and "Planned screens" fails', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Two agents build the dashboard and the forecast.',
        parts: [
            { id: 'dashboard', title: 'Dashboard and order action', brief: 'A dashboard with the open orders and a button that marks an order done.', screens: [{ name: 'Dashboard' }] },
            { id: 'forecast', title: 'Forecast', brief: 'A forecast of the orders per month.', screens: [{ name: 'Forecast' }] },
        ],
    }), say('Two agents are building it.'));
    // As in the run that was seen: the agents look around, change a screen's settings, and stop.
    kit.play(part('Dashboard and order action'), call('app_inspect_catalog', {}), say('The dashboard is ready.'));
    kit.play(part('Forecast'), call('app_update_screen', (ctx) => ({ screenId: ctx.screen('Forecast'), description: 'Orders per month' })), say('The forecast is ready.'));
    const res = await kit.run(appId, 'Build a dashboard with an order action and a forecast');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.events.find((e) => e.event === 'error'), undefined, res.text);

    for (const title of ['Dashboard and order action', 'Forecast']) {
        const more = roundsOf(title).filter((r) => r.text.includes(ONE_MORE_ROUND));
        assert.equal(more.length, 1, `${title} got exactly one more round`);
        const screen = title === 'Forecast' ? 'Forecast' : 'Dashboard';
        assert.match(more[0].text, new RegExp(`The screen \\\\"${screen}\\\\" \\(scr_[A-Za-z0-9_]+\\) has no components`), 'the note names the empty screen');
    }
    const rows = rowsOf(res);
    for (const id of ['build_dashboard', 'build_forecast']) {
        assert.equal(rows.get(id).state, 'failed', `${id} is not done`);
        assert.equal(rows.get(id).error.key, 'studio_team.why_incomplete');
    }
    assert.equal(rows.get('build_forecast').error.vars.what, 'Forecast');

    const summary = summaryOf(res);
    assert.deepEqual([summary.agents, summary.finished, summary.failed], [2, 0, 2]);
    const planned = summary.checks.find((c) => c.id === 'planned_screens');
    assert.deepEqual(planned, { id: 'planned_screens', status: 'failed', count: 2 });
    const keys = summary.left.map((l) => `${l.key}:${l.vars?.screen ?? ''}`);
    assert.ok(keys.includes('studio_team.left_screen_empty:Dashboard') && keys.includes('studio_team.left_screen_empty:Forecast'), JSON.stringify(summary.left));
    assert.ok(!summary.left.some((l) => l.key === 'studio_team.left_agent_failed'), 'the screens say what is missing; no "left as it was" for these agents');
    assert.ok(!summary.left.some((l) => l.key === 'studio_team.left_checks'), 'the planned screens are not listed twice');

    const reply = (await kit.session(appId, OWNER)).messages.at(-1);
    assert.match(reply.content, /The planned screen “Dashboard” has nothing on it yet\./);
    assert.match(reply.content, /The planned screen “Forecast” has nothing on it yet\./);
});

test('an agent that builds its screen in its one more round is done, and the planned screens pass', async () => {
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'One agent.', parts: [{ id: 'late', title: 'Late', brief: 'The late screen.', screens: [{ name: 'Late' }] }] }), say('One agent.'));
    kit.play(part('Late'), say('Done already.'), mark('Late'), fill(), say('Built it now.'));
    const res = await kit.run(appId, 'Add the late screen');
    assert.equal(res.status, 200, res.text);
    assert.equal(roundsOf('Late').filter((r) => r.text.includes(ONE_MORE_ROUND)).length, 3, 'the one more round: the section, the component, the reply');
    assert.equal(rowsOf(res).get('build_late').state, 'done');
    const summary = summaryOf(res);
    assert.equal(summary.finished, 1);
    assert.deepEqual(summary.checks.find((c) => c.id === 'planned_screens'), { id: 'planned_screens', status: 'ok', count: 0 });
    assert.ok(!summary.left.some((l) => l.key.startsWith('studio_team.left_screen_')), JSON.stringify(summary.left));
    assert.ok(screenOf(await kit.app(appId), 'Late').sections.some((s) => (s.children || []).length > 0));
});
