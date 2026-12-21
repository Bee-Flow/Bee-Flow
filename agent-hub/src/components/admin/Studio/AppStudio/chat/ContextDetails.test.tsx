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
});
