import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { renderWithClient } from '@/test/render';
import ProblemReportsPanel from './ProblemReportsPanel';

/**
 * Organisation › Reported problems: the administrator sees what members reported with the facts that came along,
 * opens an attached conversation, moves a report on, and sees how long the privacy check takes next to the AI.
 */

const LIST = {
    reports: [{
        id: 'r1', userId: 'm1', userName: 'Mia Member', status: 'new', comment: 'The summary never came',
        conversationId: 'c1', hasSnapshot: true,
        context: { screen: '/app/chat/c1', references: ['752dbaea-0d1f'], timings: [{ stage: 'privacy_scan', ms: 1800 }], appVersion: 'abc' },
        createdAt: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T10:00:00Z', solvedAt: null,
    }],
    timing: {
        days: 7,
        message: { count: 40, medianMs: 1200, p90Ms: 3400 },
        toolResults: { count: 0, medianMs: null, p90Ms: null },
        answer: { count: 38, medianMs: 6100, p90Ms: 15000 },
    },
};

let fetchSpy: MockInstance<typeof fetch>;
beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/conversation')) return new Response(JSON.stringify({ messages: [{ role: 'user', content: 'Summarise it' }] }), { status: 200 });
        if (url.includes('/api/feedback/reports/r1')) return new Response('{"ok":true,"status":"solved"}', { status: 200 });
        return new Response(JSON.stringify(LIST), { status: 200 });
    });
});
afterEach(() => { fetchSpy.mockRestore(); });

describe('ProblemReportsPanel', () => {
    it('lists a report with its facts and the privacy timing next to the AI', async () => {
        renderWithClient(<ProblemReportsPanel orgId="org-a" />);
        expect(await screen.findByText('The summary never came')).toBeInTheDocument();
        expect(screen.getByText('Mia Member')).toBeInTheDocument();
        expect(screen.getByText(/References: 752dbaea-0d1f/)).toBeInTheDocument();
        const timing = screen.getByTestId('privacy-timing');
        expect(timing).toHaveTextContent('1.2 s');
        expect(timing).toHaveTextContent('6.1 s');
        expect(timing).toHaveTextContent('Not measured yet');
        expect(String(fetchSpy.mock.calls[0][0])).toContain('orgId=org-a');
    });

    it('opens the attached conversation and marks the report solved', async () => {
        renderWithClient(<ProblemReportsPanel orgId="org-a" />);
        await screen.findByText('The summary never came');
        await userEvent.click(screen.getByRole('button', { name: 'Show the conversation' }));
        expect(await screen.findByTestId('report-conversation')).toHaveTextContent('Summarise it');
        await userEvent.selectOptions(screen.getByTestId('problem-report-status'), 'solved');
        await waitFor(() => {
            const patch = fetchSpy.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
            expect(patch).toBeTruthy();
            expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toEqual({ status: 'solved' });
        });
    });
});
