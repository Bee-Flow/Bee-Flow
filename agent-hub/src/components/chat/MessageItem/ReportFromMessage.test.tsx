import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import MessageItem from './index';
import { _clearFailedReferences } from '@/api/recentFailures';
import type { ChatMessage } from './messageTypes';

/**
 * A failed answer shows its reference and "Report this"; the report goes to the organisation's administrator with
 * that reference first, and the conversation only when the member adds it.
 */

let fetchSpy: MockInstance<typeof fetch>;
let ok = true;
beforeEach(() => {
    ok = true;
    _clearFailedReferences();
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (ok
        ? new Response('{"ok":true}', { status: 201 })
        : new Response('{"error":"down"}', { status: 503 })));
});
afterEach(() => { fetchSpy.mockRestore(); });

const user: ChatMessage = { id: 'u1', role: 'user', content: 'Summarise the contract for Jan' };
const failed: ChatMessage = {
    id: 'a1', role: 'assistant', isError: true, content: 'An unexpected error occurred', errorRef: '752dbaea-0d1f-4c2e',
    phaseTrail: [{ stage: 'privacy_scan', detail: null, startedAt: 1, durationMs: 812 }],
};

function renderFailed(incognito = false) {
    return render(<MessageItem idx={1} msg={failed} allMessages={[user, failed]} conversationId="c1" agentId="ag1" incognito={incognito} />);
}

const sentBody = () => JSON.parse(String((fetchSpy.mock.calls.at(-1)?.[1] as RequestInit).body));

describe('Report this, under a failed answer', () => {
    it('shows the reference and sends it with the description, without the conversation by default', async () => {
        renderFailed();
        expect(screen.getByText('Reference: 752dbaea')).toBeInTheDocument();
        await userEvent.click(screen.getByTestId('error-report-open'));
        await userEvent.type(screen.getByTestId('report-problem-text'), 'The summary never came');
        await userEvent.click(screen.getByTestId('report-problem-send'));
        await screen.findByTestId('report-problem-sent');
        const body = sentBody();
        expect(String(fetchSpy.mock.calls.at(-1)?.[0])).toContain('/api/feedback/report');
        expect(body.comment).toBe('The summary never came');
        expect(body.correlationIds[0]).toBe('752dbaea-0d1f-4c2e');
        expect(body.conversationId).toBe('c1');
        expect(body.timings).toEqual([{ stage: 'privacy_scan', ms: 812 }]);
        expect(body.conversation).toBeNull();
    });

    it('adds the conversation when the member switches it on', async () => {
        renderFailed();
        await userEvent.click(screen.getByTestId('error-report-open'));
        await userEvent.type(screen.getByTestId('report-problem-text'), 'Broken');
        await userEvent.click(screen.getByTestId('report-problem-attach'));
        await userEvent.click(screen.getByTestId('report-problem-send'));
        await screen.findByTestId('report-problem-sent');
        expect(sentBody().conversation.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    });

    it('never offers the conversation of an incognito chat', async () => {
        renderFailed(true);
        await userEvent.click(screen.getByTestId('error-report-open'));
        expect(screen.queryByTestId('report-problem-attach')).not.toBeInTheDocument();
    });

    it('a report that did not arrive says so and keeps the text', async () => {
        ok = false;
        renderFailed();
        await userEvent.click(screen.getByTestId('error-report-open'));
        await userEvent.type(screen.getByTestId('report-problem-text'), 'Broken');
        await userEvent.click(screen.getByTestId('report-problem-send'));
        await waitFor(() => expect(screen.getByTestId('report-problem-failed')).toBeInTheDocument());
        expect(screen.getByTestId('report-problem-text')).toHaveValue('Broken');
    });
});
