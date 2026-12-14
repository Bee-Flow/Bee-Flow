import { describe, expect, it } from 'vitest';
import { reduceTeamRun, restoreTeamRun, teamRunActive, waitingPlanId, TEAM_EVENTS } from './team';
import type { TeamRunView } from './team';
import { friendlyBuilderError } from '@/components/admin/Studio/AppStudio/chat/builderPaneModel';

// A team run in the assistant: the stream's `team_*` events build the run up, the saved
// conversation hands it back after a reload.

const play = (events: Array<[string, unknown]>): TeamRunView => {
    let run: TeamRunView | null = null;
    for (const [event, data] of events) run = reduceTeamRun(run, event, data);
    return run as TeamRunView;
};

const PLAN = {
    summary: 'Three agents build the shop.',
    agents: [
        { id: 'data', kind: 'data', title: 'Data model', screens: [], after: [] },
        { id: 'build_orders', kind: 'build', title: 'Orders', screens: ['Orders', 'Order detail'], after: ['data'] },
    ],
};

describe('a team run built from the stream', () => {
    it('the plan lists the agents as waiting; each agent event brings its row up to date and keeps the screens the plan gave it', () => {
        const run = play([
            ['team_started', { runId: 'team_1', limits: { parallel: 4 } }],
            ['team_agent', { id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'working', steps: 0 }],
            ['team_plan', PLAN],
            ['team_agent', { id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'done', steps: 2, parts: 3 }],
            ['team_agent', { id: 'data', kind: 'data', title: 'Data model', state: 'working', activity: 'Create table', steps: 1 }],
            ['team_agent', { id: 'build_orders', kind: 'build', title: 'Orders', state: 'failed', steps: 4, error: { key: 'studio_team.why_ran_out', vars: {} } }],
        ]);
        expect(run.runId).toBe('team_1');
        expect(run.plan).toBe('Three agents build the shop.');
        expect(run.agents.map((a) => [a.id, a.state])).toEqual([['coordinator', 'done'], ['data', 'working'], ['build_orders', 'failed']]);
        expect(run.agents[1].activity).toBe('Create table');
        expect(run.agents[2].screens).toEqual(['Orders', 'Order detail']);
        // What the plan said it waits for stays on the row through later events.
        expect(run.agents[2].after).toEqual(['data']);
        // The reason is a sentence by key; a bare text from the server is not shown as one.
        expect(run.agents[2].error).toEqual({ key: 'studio_team.why_ran_out', vars: {} });
        expect(reduceTeamRun(run, 'team_agent', { id: 'data', state: 'failed', error: 'it stopped' }).agents[1].error).toBeNull();
        expect(teamRunActive(run)).toBe(true);
    });

    it('the checks and the usage follow the newest event; the summary ends the run with what is left for the person', () => {
        const run = play([
            ['team_plan', PLAN],
            ['team_usage', { tokens: 1200, costCents: 3 }],
            ['team_checks', { round: 0, checks: [{ id: 'validation', status: 'ok', count: 0 }, { id: 'dry_run', status: 'failed', count: 2 }, { id: 'tests', status: 'skipped', count: 0, reason: 'owner' }] }],
            ['team_checks', { round: 1, checks: [{ id: 'validation', status: 'ok', count: 0 }, { id: 'dry_run', status: 'ok', count: 0 }] }],
            ['team_summary', {
                runId: 'team_1', agents: 2, finished: 1, failed: 1, stopped: null, rounds: 1, waitsForOwner: 2, tokens: 5400, finalized: true,
                checks: [{ id: 'validation', status: 'ok', count: 0 }, { id: 'dry_run', status: 'ok', count: 0 }],
                left: [{ key: 'studio_team.left_agent_failed', vars: { agent: 'Orders', reason: 'it stopped', nested: { no: 1 } } }, { nokey: true }],
            }],
        ]);
        expect(run.checks.map((c) => [c.id, c.status])).toEqual([['validation', 'ok'], ['dry_run', 'ok']]);
        expect(run.tokens).toBe(5400);
        expect(run.result).toMatchObject({ agents: 2, finished: 1, failed: 1, rounds: 1, waitsForOwner: 2, finalized: true, stopped: null });
        expect(run.result?.left).toEqual([{ key: 'studio_team.left_agent_failed', vars: { agent: 'Orders', reason: 'it stopped' } }]);
        expect(teamRunActive(run)).toBe(false);
    });

    it('an event it does not know, a row without an id and a state it does not know leave the run as it is', () => {
        const before = play([['team_plan', PLAN]]);
        expect(reduceTeamRun(before, 'tool_call', { name: 'x' })).toBe(before);
        expect(reduceTeamRun(before, 'team_agent', { title: 'nobody' }).agents).toEqual(before.agents);
        const odd = reduceTeamRun(before, 'team_agent', { id: 'data', state: 'exploded', kind: 'wizard' });
        expect([odd.agents[0].state, odd.agents[0].kind, odd.agents[0].title]).toEqual(['waiting', 'data', 'Data model']);
        expect(reduceTeamRun(before, 'team_checks', { checks: [{ id: 'made_up', status: 'ok' }, { id: 'tests', status: 'great' }] }).checks).toEqual([]);
        expect(TEAM_EVENTS).toEqual(['team_started', 'team_plan', 'team_agent', 'team_usage', 'team_checks', 'team_summary']);
    });
});

describe('a plan that waits for the person', () => {
    it('waits under its id, is not a run at work, and runs once a plan event says it no longer waits', () => {
        const waiting = play([['team_started', { runId: 'team_1', agentTierMissing: 'standard' }], ['team_plan', { ...PLAN, awaiting: true, planId: 'plan_7' }]]);
        expect(waiting.awaiting).toBe('plan_7');
        expect(waiting.agentTierMissing).toBe('standard');
        expect(teamRunActive(waiting)).toBe(false);
        const started = reduceTeamRun(waiting, 'team_plan', { ...PLAN, awaiting: false });
        expect(started.awaiting).toBeNull();
        expect(teamRunActive(started)).toBe(true);
        // A plan said to wait without an id cannot be started: it is shown as a plan, not as a waiting one.
        expect(play([['team_plan', { ...PLAN, awaiting: true }]]).awaiting).toBeNull();
    });

    it('a saved session names the plan it keeps; anything else is no plan', () => {
        expect(waitingPlanId({ planId: 'plan_7', plan: {} })).toBe('plan_7');
        for (const raw of [null, undefined, 'plan_7', {}, { planId: 7 }, ['plan_7']]) expect(waitingPlanId(raw)).toBeNull();
    });
});

describe('a team run restored from the saved conversation', () => {
    it('comes back with its agents, checks and summary', () => {
        const run = restoreTeamRun({
            runId: 'team_1', plan: 'Two agents.',
            agents: [{ id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'done', steps: 2, parts: 3, activity: null, error: null }, { id: 'build_a', kind: 'build', title: 'A', state: 'stopped', steps: 1, parts: 0 }],
            checks: [{ id: 'validation', status: 'ok', count: 0 }],
            result: { agents: 1, finished: 0, failed: 0, stopped: 'person', rounds: 0, waitsForOwner: 0, left: [], tokens: 700, finalized: false },
        });
        expect(run?.agents.map((a) => a.state)).toEqual(['done', 'stopped']);
        expect(run?.result?.stopped).toBe('person');
        expect(run?.tokens).toBe(700);
        expect(run?.checks).toHaveLength(1);
        expect(run?.awaiting).toBeNull();
    });

    it('a kept plan that still waits comes back waiting, with the note about the agents\' tier', () => {
        const run = restoreTeamRun({
            runId: 'team_2', plan: 'Two agents.', awaiting: 'plan_7', agentTierMissing: 'standard',
            agents: [{ id: 'build_a', kind: 'build', title: 'A', state: 'waiting', screens: ['A'], after: ['data'] }], checks: [], result: null,
        });
        expect([run?.awaiting, run?.agentTierMissing, run?.agents[0].after]).toEqual(['plan_7', 'standard', ['data']]);
        expect(teamRunActive(run)).toBe(false);
    });

    it('is nothing when what was kept is not a run', () => {
        for (const raw of [null, 'team', {}, { agents: [] }, { agents: [{ title: 'no id' }] }]) expect(restoreTeamRun(raw)).toBeNull();
    });
});

describe('a team request the server refused', () => {
    it('reads as a sentence with a key for every code the route answers, never as the raw answer', () => {
        const t = ((key: string, fallback?: string) => `${key}|${fallback ?? ''}`) as never;
        const said = (code: string) => friendlyBuilderError(code, 'Not found', t).message;
        expect(said('team_build_off')).toBe('studio_team.off|Building with a team is turned off for this app.');
        expect(said('team_run_active')).toMatch(/^studio_team\.busy\|/);
        expect(said('team_plan_gone')).toMatch(/^studio_team\.plan_gone\|/);
        expect(said('team_plan_stale')).toMatch(/^studio_team\.plan_stale\|/);
    });
});
