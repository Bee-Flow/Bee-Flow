/**
 * The run's snapshot and its events (./researchSnapshot.mts): what goes on the wire is display-restored, what is
 * stored stays tokenised.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchSnapshot.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const snap = require('./researchSnapshot.mts');
const { fakeTurn, startRun } = require('../../../../testUtils/researchTurn.testkit');

const step = (id, round = 1) => ({ id, round, question: `Question ${id} for [email_1]`, sources: ['web'], depth: 'lookup' });
const plan = (steps) => ({ mode: 'research', reason: '', title: 'Rates for [email_1]', complexity: 'normal', steps });

function tokenRun() {
    const turn = fakeTurn({ piiTokenMap: { '[email_1]': 'jan@example.com' } });
    return { turn, run: startRun(turn) };
}

test('events are display-restored; the stored snapshot stays tokenised', () => {
    const { turn, run } = tokenRun();
    snap.setPlan(run, plan([step('s1')]));
    snap.stepStarted(run, step('s1'), { tier: 'fast', modelId: 'm-fast' }, 1000);
    snap.stepFinished(run, { stepId: 's1', status: 'done', findings: 'Notes on [email_1]', error: null, toolCount: 2, durationMs: 5 });
    snap.completeRun(run, 'done', { citations: { links: 1, matched: 1, unmatched: [] } });
    const planEvent = turn.events.find((e) => e.event === 'swarm_plan').data;
    assert.equal(planEvent.title, 'Rates for jan@example.com');
    assert.equal(planEvent.steps[0].question, 'Question s1 for jan@example.com');
    assert.equal(turn.events.find((e) => e.event === 'swarm_worker_completed').data.findings, 'Notes on jan@example.com');
    const done = turn.events.find((e) => e.event === 'swarm_completed').data;
    assert.equal(done.snapshot.steps[0].findings, 'Notes on jan@example.com');
    assert.equal(run.snapshot.title, 'Rates for [email_1]');
    assert.equal(run.snapshot.steps[0].findings, 'Notes on [email_1]');
    assert.equal(run.snapshot.state, 'done');
    assert.equal(run.snapshot.steps[0].tier, 'fast');
    assert.equal(run.snapshot.steps[0].modelId, 'm-fast');
});

test('activity is upserted by call id and capped at 40', () => {
    const { turn, run } = tokenRun();
    snap.setPlan(run, plan([step('s1')]));
    for (let i = 0; i < 45; i++) snap.stepActivity(run, 's1', { callId: `c${i}`, kind: 'search', toolName: 'agent_search', label: `q${i}`, status: 'start', at: i });
    snap.stepActivity(run, 's1', { callId: 'c44', kind: 'search', toolName: 'agent_search', label: 'q44', status: 'done', at: 99 });
    const { activity } = run.snapshot.steps[0];
    assert.equal(activity.length, snap.ACTIVITY_MAX);
    assert.equal(activity[0].callId, 'c5');
    assert.equal(activity.at(-1).status, 'done');
    assert.equal(turn.events.filter((e) => e.event === 'swarm_worker_tool').length, 46);
});

test('a plan update is a full replacement that keeps the state of known steps', () => {
    const { turn, run } = tokenRun();
    snap.setPlan(run, plan([step('s1'), step('s2')]));
    snap.stepFinished(run, { stepId: 's1', status: 'done', findings: 'n', error: null, toolCount: 1, durationMs: 1 });
    snap.setPlan(run, plan([step('s1'), step('f1', 2)]));
    assert.deepEqual(run.snapshot.steps.map((s) => [s.id, s.status]), [['s1', 'done'], ['f1', 'pending']]);
    const plans = turn.events.filter((e) => e.event === 'swarm_plan');
    assert.deepEqual(plans.at(-1).data.steps.map((s) => s.id), ['s1', 'f1']);
});

test('phases: the write phase names its model; sources are sent only on a change', () => {
    const { turn, run } = tokenRun();
    snap.startPhase(run, 'write', { tier: 'thinking', modelId: 'm-thinking' }, 10);
    snap.endPhase(run, 'write', 'done', 25);
    snap.endPhase(run, 'review', 'skipped', 30);
    const started = turn.events.find((e) => e.event === 'swarm_phase_started').data;
    assert.deepEqual(started, { phaseId: 'write', startedAt: 10, tier: 'thinking', modelId: 'm-thinking' });
    assert.deepEqual(run.snapshot.phases.find((p) => p.id === 'write'), { id: 'write', status: 'done', startedAt: 10, durationMs: 15 });
    assert.equal(run.snapshot.phases.find((p) => p.id === 'review').durationMs, 0);
    snap.setSources(run, { found: 2, read: 1 });
    snap.setSources(run, { found: 2, read: 1 });
    assert.equal(turn.events.filter((e) => e.event === 'swarm_sources').length, 1);
});

test('mapSnapshotText reaches every text field and leaves the input untouched', () => {
    const { run } = tokenRun();
    snap.setPlan(run, plan([step('s1')]));
    snap.stepActivity(run, 's1', { callId: 'c', kind: 'read', toolName: 'read_url', label: 'a.nl/[email_1]', status: 'done', at: 1 });
    run.snapshot.review = { complete: false, added: 0, conflicts: ['[email_1] disagrees'] };
    run.snapshot.citations = { links: 1, matched: 0, unmatched: ['https://x.nl/[email_1]'] };
    run.snapshot.steps[0].findings = 'f [email_1]';
    const mapped = snap.mapSnapshotText(run.snapshot, (t) => t.split('[email_1]').join('X'));
    const text = JSON.stringify(mapped);
    assert.ok(!text.includes('[email_1]'), text);
    assert.ok(JSON.stringify(run.snapshot).includes('[email_1]'));
});
