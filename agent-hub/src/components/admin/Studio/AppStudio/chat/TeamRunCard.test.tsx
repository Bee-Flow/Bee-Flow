import { act, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import BuilderComposer from './BuilderComposer';
import TeamRunCard from './TeamRunCard';
import { APP_WORK_MODES } from './appWorkModes';
import { useTeamChoice, useTeamOption } from './useTeamBuild';
import { reduceTeamRun } from '@/hooks/appBuilderStream/team';
import type { TeamRunView } from '@/hooks/appBuilderStream/team';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';

// The card of a team run in the assistant's transcript (the plan, a row per agent, the checks of
// the whole app, the summary, and the start of a plan that waits), and the independent Team choice.

const build = (events: Array<[string, unknown]>): TeamRunView => {
    let run: TeamRunView | null = null;
    for (const [event, data] of events) run = reduceTeamRun(run, event, data);
    return run as TeamRunView;
};

const PLAN = { summary: 'Two agents build the shop.', agents: [
    { id: 'data', kind: 'data', title: 'Data model', screens: [], after: [] },
    { id: 'build_orders', kind: 'build', title: 'Bestellingen', screens: ['Orders', 'Order detail'], after: ['data'] },
    { id: 'build_stock', kind: 'build', title: 'Voorraad', screens: ['Stock'], after: ['data', 'build_orders'] },
] };

const AT_WORK: Array<[string, unknown]> = [
    ['team_agent', { id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'done', steps: 2, parts: 3 }],
    ['team_plan', PLAN],
    ['team_agent', { id: 'data', kind: 'data', title: 'Data model', state: 'done', steps: 2 }],
    ['team_agent', { id: 'build_orders', kind: 'build', title: 'Bestellingen', state: 'working', activity: 'Add components', steps: 3 }],
];

const rowOf = (title: string): HTMLElement => {
    const row = screen.getAllByTestId('team-agent-row').find((r) => within(r).queryByText(title));
    if (!row) throw new Error(`no row for ${title}`);
    return row;
};

describe('TeamRunCard', () => {
    it('shows failed tests once without an all-green progress bar on an older saved run', () => {
        const issue = { key: 'studio_team.left_fix_failed', vars: { agent: 'Tests', reason: { key: 'studio_team.why_rounds' } } };
        const run = build([
            ['team_agent', { id: 'tests', kind: 'tests', title: 'Tests', state: 'done' }],
            ['team_summary', { agents: 1, finished: 1, failed: 0, finalized: true,
                checks: [{ id: 'tests', status: 'failed', count: 3 }], left: [issue, issue] }],
        ]);
        render(<TeamRunCard run={run} running={false} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Some tests failed.');
        expect(within(screen.getByTestId('team-left')).getAllByRole('listitem')).toHaveLength(1);
        expect(screen.queryByText('1 of 1 finished')).toBeNull();
    });

    it('uses the translated verb for a team step and never shows a refused edit as complete', () => {
        const run = (ok: boolean) => build([...AT_WORK, ['team_agent', {
            id: 'build_orders', state: 'working', steps: 4, activity: 'Legacy English label',
            activityStep: { name: 'app_add_components', ok, arguments: 'private value' },
        }]]);
        const working = run(true);
        expect(working.agents.find(a => a.id === 'build_orders')?.activityStep)
            .toEqual({ name: 'app_add_components', ok: true });
        const { rerender } = render(<TeamRunCard run={working} running />);
        expect(within(rowOf('Bestellingen')).getByText('Added components')).toBeTruthy();
        expect(screen.queryByText('Legacy English label')).toBeNull();
        rerender(<TeamRunCard run={run(false)} running />);
        expect(within(rowOf('Bestellingen')).getByText('Not applied')).toBeTruthy();
        expect(screen.queryByText('Added components')).toBeNull();
    });

    it('shows a live capacity wait only on the affected row and clears it when the task resumes', () => {
        const event = { id: 'build_orders', kind: 'build', title: 'Bestellingen', state: 'working', steps: 3 };
        const waiting = build([...AT_WORK, ['team_agent', { ...event, waitingForModel: true }]]);
        const { rerender } = render(<TeamRunCard run={waiting} running />);
        expect(rowOf('Bestellingen')).toHaveTextContent('This part will resume automatically.');
        expect(rowOf('Voorraad')).not.toHaveTextContent('Waiting for the AI service');
        const ready = build([...AT_WORK, ['team_agent', { ...event, waitingForModel: true }],
            ['team_agent', { ...event, waitingForModel: false, activity: 'Add components' }]]);
        rerender(<TeamRunCard run={ready} running />);
        expect(rowOf('Bestellingen')).not.toHaveTextContent('Waiting for the AI service');
        expect(rowOf('Bestellingen')).toHaveTextContent('Add components');
    });

    it.each([
        ['why_model_busy', 'the AI service was limiting requests'],
        ['why_context_full', 'too large for one AI request'],
        ['why_placement', 'place the content on the screen'],
    ])('explains %s on the affected screen row', (reason, words) => {
        const run = build([...AT_WORK, ['team_agent', {
            id: 'build_orders', kind: 'build', title: 'Bestellingen', state: 'failed', error: { key: 'studio_team.' + reason },
        }]]);
        render(<TeamRunCard run={run} running={false} />);
        expect(rowOf('Bestellingen')).toHaveTextContent(words);
    });

    it('shows the coordinator\'s plan and a row per agent: what it builds, what it waits for, what it is doing and its state', async () => {
        render(<TeamRunCard run={build(AT_WORK)} running />);
        expect(screen.getByTestId('team-plan').textContent).toBe('Two agents build the shop.');
        const disclosure = screen.getByText('Team activity');
        expect(disclosure.closest('details')).toHaveAttribute('open');
        expect(screen.getByText('1 of 3 finished')).toBeVisible();
        await userEvent.click(disclosure);
        expect(disclosure.closest('details')).not.toHaveAttribute('open');
        await userEvent.click(disclosure);
        expect(disclosure.closest('details')).toHaveAttribute('open');
        expect(screen.getAllByTestId('team-agent-row')).toHaveLength(4);
        const orders = rowOf('Bestellingen');
        expect(orders.dataset.agentState).toBe('working');
        expect(within(orders).getByText('Working')).toBeTruthy();
        expect(within(orders).getByText('Screens: Orders, Order detail')).toBeTruthy();
        expect(within(orders).getByText('Add components')).toBeTruthy();
        // A part is named by the title its plan gave it; the agents of one kind by their kind, in the person's language.
        expect(within(rowOf('Voorraad')).getByText('Waits for: Data model, Bestellingen')).toBeTruthy();
        expect(within(rowOf('Voorraad')).getByText('Waiting')).toBeTruthy();
        expect(within(rowOf('Coordinator')).getByText('Done')).toBeTruthy();
        // While the agents work the card says how to stop and what stopping keeps.
        expect(screen.getByRole('status')).toHaveTextContent('Stopping keeps completed work.');
        expect(screen.queryByTestId('team-result')).toBeNull();
        expect(screen.queryByTestId('team-plan-waiting')).toBeNull();
    });

    it('an agent that did not finish says why, in the person\'s words; the checks and the summary say what was built and what is left', () => {
        const why = { key: 'studio_team.why_waits', vars: { agent: 'Bestellingen' } };
        const run = build([
            ...AT_WORK,
            ['team_agent', { id: 'build_orders', kind: 'build', title: 'Bestellingen', state: 'failed', steps: 6, error: { key: 'studio_team.why_rounds' } }],
            ['team_agent', { id: 'build_stock', kind: 'build', title: 'Voorraad', state: 'skipped', error: why }],
            ['team_summary', {
                agents: 3, finished: 1, failed: 2, stopped: null, rounds: 1, waitsForOwner: 1, tokens: 12500, finalized: true,
                checks: [{ id: 'validation', status: 'ok', count: 0 }, { id: 'planned_screens', status: 'failed', count: 1 }, { id: 'dry_run', status: 'failed', count: 2 }, { id: 'tests', status: 'skipped', count: 0, reason: 'owner' }],
                left: [{ key: 'studio_team.left_agent_failed', vars: { agent: 'Voorraad', reason: why } }, { key: 'studio_team.left_screen_empty', vars: { screen: 'Dashboard' } }, { key: 'studio_team.left_fix_failed', vars: { agent: { key: 'studio_team.kind_data' }, reason: { key: 'studio_team.why_model', vars: { code: 'model_rejected' } } } }],
            }],
        ]);
        render(<TeamRunCard run={run} running={false} />);
        expect(within(rowOf('Bestellingen')).getByText('Not finished')).toBeTruthy();
        expect(within(rowOf('Bestellingen')).getByText('it ran out of rounds before its part was valid')).toBeTruthy();
        expect(within(rowOf('Voorraad')).getByText('it waits for “Bestellingen”, which did not finish')).toBeTruthy();
        expect(within(rowOf('Bestellingen')).getByText('Steps: 6')).toBeTruthy();

        const checks = within(screen.getByTestId('team-checks'));
        expect(checks.getByText('App structure')).toBeTruthy();
        expect(checks.getByText('Passed')).toBeTruthy();
        expect(checks.getByText('Problems: 2')).toBeTruthy();
        expect(checks.getByText('The owner runs this')).toBeTruthy();
        // The screens the plan gave the agents: a check of its own, and one sentence per empty screen.
        expect(checks.getByText('Planned screens')).toBeTruthy();
        expect(checks.getByText('1 empty or missing')).toBeTruthy();

        const result = screen.getByTestId('team-result').textContent || '';
        expect(result).toContain('1 of 3 agents finished');
        expect(screen.getByText('The app is saved.')).toBeVisible();
        expect(screen.getByRole('alert')).toHaveTextContent('Some work needs attention.');
        expect(screen.getByTestId('team-result').closest('details')).not.toHaveAttribute('open');
        expect(result).toContain('Rounds of fixes: 1');
        expect(result).toContain('Waiting for the owner: 1');
        expect(result).toMatch(/Tokens used: 12[.,\s]?500/);
        const left = within(screen.getByTestId('team-left'));
        // A reason inside a sentence, and an agent named by its kind, are each said in the person's language.
        expect(left.getByText('“Voorraad” did not finish, so its part was left as it was: it waits for “Bestellingen”, which did not finish')).toBeTruthy();
        expect(left.getByText('The planned screen “Dashboard” has nothing on it yet.')).toBeTruthy();
        expect(left.getByText('A fix by “Data model” was not saved: the assistant stopped responding')).toBeTruthy();
        expect(screen.queryByText(/model_rejected/)).toBeNull();
        expect(screen.queryByText(/Stopping keeps completed work/)).toBeNull();
    });

    it('a run that was stopped has nobody at work: agents the stream left working or waiting read as stopped, finished ones stay done', () => {
        render(<TeamRunCard run={build(AT_WORK)} running={false} />);
        const orders = rowOf('Bestellingen');
        expect(within(orders).queryByText('Add components')).toBeNull();
        expect(within(orders).getByText('Stopped')).toBeTruthy();
        expect(orders.dataset.agentState).toBe('stopped');
        expect(within(rowOf('Voorraad')).getByText('Stopped')).toBeTruthy();
        expect(within(rowOf('Coordinator')).getByText('Done')).toBeTruthy();
    });

    it('a plan that waits shows how many agents it takes and two actions: start it, or change it; only the plan the server still keeps can be started', async () => {
        const user = userEvent.setup();
        const waiting = build([['team_agent', { id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'done' }], ['team_plan', { ...PLAN, awaiting: true, planId: 'tplan_1' }]]);
        const onStart = vi.fn();
        const onChange = vi.fn();
        const { rerender } = render(<TeamRunCard run={waiting} waiting onStartPlan={onStart} onChangePlan={onChange} />);
        const box = within(screen.getByTestId('team-plan-waiting'));
        expect(box.getByText(/This plan waits for you\. Nothing is built before you start it\./)).toBeTruthy();
        expect(box.getByText(/Agents: 3/)).toBeTruthy();
        expect(screen.getByText('Team activity').closest('details')).toHaveAttribute('open');
        // The agents of a plan that waits are waiting, not stopped, and nobody is at work.
        expect(within(rowOf('Voorraad')).getByText('Waiting')).toBeTruthy();
        expect(screen.queryByText(/Stopping keeps completed work/)).toBeNull();
        await user.click(box.getByRole('button', { name: 'Start' }));
        expect(onStart).toHaveBeenCalledWith('tplan_1');
        await user.click(box.getByRole('button', { name: 'Change the plan' }));
        expect(onChange).toHaveBeenCalledTimes(1);

        // Another turn is busy: the plan cannot be started right now.
        rerender(<TeamRunCard run={waiting} waiting busy onStartPlan={onStart} onChangePlan={onChange} />);
        expect(screen.getByTestId('team-plan-start')).toBeDisabled();
        // A plan that was replaced or started shows as it was, without the actions.
        rerender(<TeamRunCard run={waiting} waiting={false} onStartPlan={onStart} onChangePlan={onChange} />);
        expect(screen.queryByTestId('team-plan-waiting')).toBeNull();
    });

    it('keeps implementation names out of a failed team check and surfaces the owner action', () => {
        const run = build([
            ['team_agent', { id: 'custom', kind: 'code', title: 'src/part.tsx', state: 'failed' }],
            ['team_summary', {
                agents: 1, finished: 0, failed: 1, finalized: false,
                checks: [{ id: 'code_build', status: 'failed', count: 1 }],
                left: [{ key: 'studio_team.left_code_stays' }],
            }],
        ]);
        render(<TeamRunCard run={run} />);
        expect(screen.getByRole('alert')).toBeVisible();
        expect(screen.getByText(/Ask the owner to review/)).toBeVisible();
        expect(screen.getByText('Component check')).toBeInTheDocument();
        expect(screen.getByText('Custom components')).toBeInTheDocument();
        expect(screen.queryByText(/code|\.tsx/i)).toBeNull();
    });

    it('says once when the tier set for the agents cannot be used here', () => {
        render(<TeamRunCard run={build([['team_started', { runId: 'team_1', agentTierMissing: 'economy' }], ...AT_WORK])} running />);
        expect(screen.getByTestId('team-tier-missing').textContent).toBe('The tier set for the agents (economy) cannot be used here, so they work on your tier.');
    });

    it('shows the tier the coordinator picked beside each agent, and says once which picked tier cannot be used here', () => {
        render(<TeamRunCard run={build([
            ...AT_WORK,
            ['team_agent', { id: 'data', kind: 'data', title: 'Data model', state: 'done', tier: 'pro', tierMissing: null }],
            ['team_agent', { id: 'build_orders', kind: 'build', title: 'Bestellingen', state: 'working', tier: 'thinking', tierMissing: 'pro' }],
            ['team_agent', { id: 'build_stock', kind: 'build', title: 'Voorraad', state: 'working', tier: 'fast', tierMissing: null }],
            ['team_agent', { id: 'build_stock', kind: 'build', title: 'Voorraad', state: 'working', activity: 'Add components' }],
        ])} running />);
        expect(within(rowOf('Data model')).getByTestId('team-agent-tier').textContent).toBe('Deep Thinking');
        expect(within(rowOf('Bestellingen')).getByTestId('team-agent-tier').textContent).toBe('Think');
        expect(within(rowOf('Voorraad')).getByTestId('team-agent-tier').textContent).toBe('Fast'); // a later row event without a tier keeps it
        expect(within(rowOf('Coordinator')).queryByTestId('team-agent-tier')).toBeNull();
        expect(screen.getByTestId('team-tier-missing').textContent).toBe('The tier set for the agents (pro) cannot be used here, so they work on your tier.');
    });
});

describe('Team alongside the model choice', () => {
    const option = (props: Partial<Parameters<typeof useTeamOption>[0]> = {}) => renderHook(() => useTeamOption({ offered: true, chosen: true, workMode: 'build', onChoose: vi.fn(), ...props })).result.current;

    it('is offered only where a team can build the app; a turn is a team\'s when it is chosen and the work mode builds', () => {
        expect(option({ offered: false })).toEqual({ active: false, option: null });
        expect(option().active).toBe(true);
        expect(option().option).toMatchObject({ id: 'team', label: 'Team', description: 'Several agents build at once, led by a coordinator', selected: true, disabled: false });
        expect(option({ chosen: false })).toMatchObject({ active: false, option: { selected: false, disabled: false } });
        // The work mode keeps its meaning: with a team too, the modes that plan first and the one that builds at once.
        for (const mode of ['describe', 'plan', 'build']) expect(option({ workMode: mode }).active).toBe(true);
    });

    it('is not used with "Just advise": the entry says so and cannot be chosen, and the turn is the assistant\'s own', () => {
        const advise = option({ workMode: 'discuss' });
        expect(advise.active).toBe(false);
        expect(advise.option).toMatchObject({ selected: false, disabled: true, description: 'Not used with “Just advise”: the assistant answers by itself' });
    });

    it('the choice is kept per app', () => {
        setCurrentUser('u-team');
        scopedStorage.removeItem('appBuilderTeam:app-1');
        const one = renderHook(() => useTeamChoice('app-1'));
        expect(one.result.current[0]).toBe(false);
        act(() => one.result.current[1](true));
        expect(one.result.current[0]).toBe(true);
        expect(renderHook(() => useTeamChoice('app-1')).result.current[0]).toBe(true);
        expect(renderHook(() => useTeamChoice('app-2')).result.current[0]).toBe(false);
        act(() => one.result.current[1](false));
        expect(renderHook(() => useTeamChoice('app-1')).result.current[0]).toBe(false);
    });

    const composer = (teamOption: ReturnType<typeof option>['option'], onTierChange = vi.fn()) => {
        render(
            <BuilderComposer
                initialPrompt="" busy={false} composerRef={createRef<HTMLTextAreaElement>()} onSend={vi.fn()} onStop={vi.fn()}
                modelTiers={{ fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-think' } } as never} tier="fast" onTierChange={onTierChange} forcedTier={null}
                workMode="build" onWorkModeChange={vi.fn()} alwaysPlanLarge onAlwaysPlanLargeChange={vi.fn()} teamOption={teamOption}
            />,
        );
        return onTierChange;
    };

    it('can choose a team without opening the model menu or changing models', async () => {
        const user = userEvent.setup();
        const onChoose = vi.fn();
        const onTierChange = composer(option({ chosen: false, onChoose }).option);
        const team = screen.getByRole('button', { name: 'Team' });
        expect(team).toHaveAttribute('aria-pressed', 'false');
        expect(team).toHaveAccessibleDescription(/more tokens/);
        await user.click(team);
        expect(onChoose).toHaveBeenCalledWith(true);
        expect(onTierChange).not.toHaveBeenCalled();
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('changing the model leaves Team selected until the person chooses one assistant', async () => {
        const user = userEvent.setup();
        const onChoose = vi.fn();
        const onTierChange = composer(option({ onChoose }).option);
        const team = screen.getByRole('button', { name: 'Team' });
        expect(team).toHaveAttribute('aria-pressed', 'true');
        await user.click(screen.getByTestId('model-tier-trigger'));
        expect(screen.queryByTestId('model-tier-team')).toBeNull();
        expect(screen.getByTestId('model-tier-fast')).toHaveAttribute('aria-checked', 'true');
        await user.click(screen.getByTestId('model-tier-thinking'));
        expect(onTierChange).toHaveBeenCalledWith('thinking');
        expect(onChoose).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'One assistant' }));
        expect(onChoose).toHaveBeenCalledWith(false);
    });

    it('explains why a discussion cannot start an agent team', () => {
        composer(option({ workMode: 'discuss' }).option);
        const team = screen.getByRole('button', { name: 'Team' });
        expect(team).toBeDisabled();
        expect(team).toHaveAccessibleDescription(/Just advise/);
    });

    it('without a team on offer the picker has the depths only, and the work modes are the assistant\'s own four', async () => {
        const user = userEvent.setup();
        composer(null);
        expect(screen.queryByRole('button', { name: 'Team' })).toBeNull();
        await user.click(screen.getByTestId('model-tier-trigger'));
        expect(screen.queryByTestId('model-tier-team')).toBeNull();
        expect(screen.queryByRole('separator')).toBeNull();
        expect(APP_WORK_MODES.map((m) => m.id)).toEqual(['describe', 'discuss', 'plan', 'build']);
    });
});
