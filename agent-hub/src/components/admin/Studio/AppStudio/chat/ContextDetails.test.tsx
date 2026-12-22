import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { reduceTeamRun, restoreTeamRun } from '@/hooks/appBuilderStream/team';
import { readModelUsage, readContextWindow } from '@/hooks/appBuilderStream/contextUsage';
import ContextDetails from './ContextDetails';
import { AgentUsage } from './TeamProgress';

const totals = {
    inputTokens: 900, outputTokens: 3, cachedTokens: 150, createdTokens: 22,
    observedInput: 200, observedRounds: 1, rounds: 3,
};
const capacity = {
    window: 8192, estimatedInput: 430, inputLimit: 700, maxOutput: 1200,
    removedHistory: 2, removedRounds: 0, available: 30, offered: 8,
};

describe('Context and cache receipts', () => {
    it('measures reuse only over requests with a provider counter and labels estimates separately', async () => {
        render(<ContextDetails item={{ modelUsage: totals, contextWindow: capacity }} />);
        const summary = screen.getByText('Context and usage');
        expect(summary.closest('details')).not.toHaveAttribute('open');
        await userEvent.setup().click(summary);
        expect(screen.getByText('150 of 200 (75%)')).toBeVisible();
        expect(screen.getByText('Reuse was measured for 1 of 3 requests.')).toBeVisible();
        expect(screen.getByText('Written to cache')).toBeVisible();
        expect(screen.getByRole('meter', { name: 'Latest request' })).toHaveAttribute('value', '430');
        expect(screen.getByText(/Older steps/)).toBeVisible();
        expect(screen.getByText(/look up more tools/)).toBeVisible();
    });

    it('distinguishes no reading from zero hits and accepts old transcripts', () => {
        const { container, rerender } = render(<ContextDetails item={{ role: 'assistant' }} />);
        expect(container).toBeEmptyDOMElement();
        const stats = { ...totals, cachedTokens: 0, createdTokens: 0 };
        rerender(<ContextDetails item={{ modelUsage: { ...stats, observedInput: 0, observedRounds: 0 } }} />);
        expect(screen.getByText('Not reported')).toBeInTheDocument();
        expect(screen.queryByText('Written to cache')).toBeNull();
        rerender(<ContextDetails item={{ modelUsage: stats }} />);
        expect(screen.getByText('0 of 200 (0%)')).toBeInTheDocument();
        expect(screen.queryByText('Not reported')).toBeNull();
    });

    it('rejects invalid counts, strips unrelated fields, and never shows raw provider data', () => {
        for (const bad of [NaN, '0', Infinity, 1.5, -1, 201]) {
            expect(readModelUsage({ ...totals, cachedTokens: bad })).toBeUndefined();
        }
        expect(readModelUsage({ ...totals, observedRounds: 0 })).toBeUndefined();
        expect(readModelUsage({ ...totals, observedRounds: 4 })).toBeUndefined();
        expect(readModelUsage({ ...totals, observedInput: 901 })).toBeUndefined();
        expect(readContextWindow({ ...capacity, offered: 31 })).toBeUndefined();
        expect(readContextWindow({ ...capacity, inputLimit: 0 })).toBeUndefined();
        expect(readContextWindow({ ...capacity, prompt: 'private' })).toEqual(capacity);
        expect(readModelUsage({ ...totals, provider: 'private' })).toEqual(totals);
    });

    it('keeps individual and combined counts distinct through progress events and a reload', () => {
        const start = reduceTeamRun(null, 'team_agent', { id: 'a', title: 'Checks', kind: 'tests', state: 'running' });
        const agentUsage = { ...totals, inputTokens: 200, observedRounds: 1, rounds: 1 };
        const progress = reduceTeamRun(start, 'team_usage', { agentId: 'a', agentUsage, modelUsage: totals });
        const end = reduceTeamRun(progress, 'team_agent', { id: 'a', state: 'done' });
        const team = restoreTeamRun(JSON.parse(JSON.stringify(end)));
        expect(team?.agents[0].modelUsage).toEqual(agentUsage);
        expect(team?.modelUsage).toEqual(totals);
        if (!team) throw new Error('No team snapshot');
        render(<><ContextDetails item={{ contextWindow: capacity, modelUsage: agentUsage }} team={team} />
            <AgentUsage agent={team.agents[0]} /></>);
        expect(screen.getByText('All agents combined')).toBeInTheDocument();
        expect(screen.getByText('Coordinator’s latest request')).toBeInTheDocument();
        expect(screen.getByText('900')).toBeInTheDocument();
        expect(screen.getByText('203 tokens used · 150 reused')).toBeInTheDocument();
    });

    it('shows whose input was reused, with one denominator per group and no double counting', async () => {
        const lead = { ...totals, inputTokens: 112916, observedInput: 112916, cachedTokens: 100203, observedRounds: 3 };
        const work = { ...totals, inputTokens: 395000, observedInput: 395000, cachedTokens: 0, observedRounds: 3 };
        const all = { ...totals, inputTokens: 902916, observedInput: 902916, cachedTokens: 100203, rounds: 9, observedRounds: 9 };
        const team = restoreTeamRun({ modelUsage: all, agents: [
            { id: 'c', kind: 'coordinator', modelUsage: lead }, { id: 'a', kind: 'build', modelUsage: work },
            { id: 'b', kind: 'data', modelUsage: work }, { id: 't', kind: 'tests', state: 'waiting' },
        ] });
        if (!team) throw new Error('No team snapshot');
        const { rerender } = render(<ContextDetails item={{}} team={team} />);
        await userEvent.setup().click(screen.getByText('Context and usage'));
        expect(screen.getByText('100,203 of 902,916 (11%)')).toBeVisible();
        expect(screen.getByText('100,203 of 112,916 (89%)')).toBeVisible();
        expect(screen.getByText('0 of 790,000 (0%)')).toBeVisible();
        // A missing event or an old snapshot cannot be attributed to an unseen worker.
        rerender(<ContextDetails item={{}} team={{ ...team, agents: team.agents.slice(0, 2) }} />);
        expect(screen.queryByText('Reused by specialists')).toBeNull();
        expect(screen.getByText('100,203 of 902,916 (11%)')).toBeVisible();
    });

    it('qualifies partial measurements on each row and never treats unreported rounds as zero', () => {
        const team = restoreTeamRun({ agents: [{ id: 'a', kind: 'build', modelUsage: totals }] });
        if (!team) throw new Error('No team snapshot');
        const agent = team.agents[0];
        const { rerender } = render(<AgentUsage agent={agent} />);
        expect(screen.getByText('Reuse was measured for 1 of 3 requests.')).toBeVisible();
        const unknown = { ...totals, cachedTokens: 0, observedInput: 0, observedRounds: 0 };
        rerender(<AgentUsage agent={{ ...agent, modelUsage: unknown }} />);
        expect(screen.getByText('903 tokens used · reuse not reported')).toBeVisible();
        expect(screen.queryByText(/0 reused/)).toBeNull();
    });
});
