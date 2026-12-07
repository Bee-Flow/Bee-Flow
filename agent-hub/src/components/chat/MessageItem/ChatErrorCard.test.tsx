import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import MessageItem from './index';
import type { ChatMessage } from './messageTypes';

/**
 * A failed answer in the member's words: "Bee could not answer", "Try again" and "Report to my administrator".
 * The provider's own text (name, status code, JSON) is only behind the closed "Details" line, and nothing that
 * belongs to an answer (thumbs, "How I got this answer", the retry menu, "Failed to send") sits under it.
 */
const PROVIDER_401 = 'API error: mistral API error 401: {"detail":"Invalid API Key"}';
const user: ChatMessage = { id: 'u1', role: 'user', content: 'Summarise our moving plan' };
const failed = (extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id: 'a1', role: 'assistant', isError: true, content: PROVIDER_401, errorRef: '752dbaea-0d1f-4c2e',
    modelId: 'mistral-small', autoSelectedTier: 'fast', timestamp: '2026-11-27T10:00:00Z', ...extra,
});

function renderFailed(msg: ChatMessage, onRetry = vi.fn(), modelTiers?: Record<string, { modelId?: string }>) {
    render(<MessageItem idx={1} msg={msg} allMessages={[user, msg]} conversationId="c1" onRetry={onRetry} modelTiers={modelTiers} />);
    return onRetry;
}

describe('the error card under a failed answer', () => {
    it('says Bee could not answer and keeps the technical text behind a closed Details line', () => {
        renderFailed(failed());
        expect(screen.getByText('Bee could not answer')).toBeVisible();
        const details = screen.getByTestId('chat-error-details') as HTMLDetailsElement;
        expect(details.open).toBe(false);
        expect(details).toContainElement(screen.getByText(PROVIDER_401));
        expect(details).toContainElement(screen.getByText('Reference: 752dbaea'));
    });

    it('offers Try again, which regenerates this answer', async () => {
        const onRetry = renderFailed(failed());
        await userEvent.click(screen.getByTestId('chat-error-retry'));
        expect(onRetry).toHaveBeenCalledWith(1);
    });

    it('offers "Try with another model" when there is more than one tier (LOSS-AUDIT 2.17)', async () => {
        const onRetry = renderFailed(failed(), vi.fn(), { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-think' } });
        await userEvent.click(screen.getByRole('button', { name: /Try with another model/ }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Think' }));
        expect(onRetry).toHaveBeenCalledWith(1, 'thinking');
    });

    it('offers no other model when only Auto is there', () => {
        renderFailed(failed(), vi.fn(), {});
        expect(screen.queryByTestId('chat-error-retry-tier')).toBeNull();
    });

    it('offers Report to my administrator', () => {
        renderFailed(failed());
        expect(screen.getByTestId('error-report-open')).toHaveTextContent('Report to my administrator');
    });

    it('shows no answer controls under an error', () => {
        renderFailed(failed());
        expect(screen.queryByTestId('msg-thumbs-up')).not.toBeInTheDocument();
        expect(screen.queryByTestId('msg-thumbs-down')).not.toBeInTheDocument();
        expect(screen.queryByTestId('msg-retry-btn')).not.toBeInTheDocument();
        expect(screen.queryByText('Details of this answer')).not.toBeInTheDocument();
        expect(screen.queryByText('Failed to send')).not.toBeInTheDocument();
    });

    it('keeps the privacy info under an error turn, without a second retry (LOSS-AUDIT 2.17)', async () => {
        const onRetry = renderFailed(failed({ tokenisationInfo: { count: 2 }, toolHistory: [{ name: 'search', startTime: 1, endTime: 2 }] as ChatMessage['toolHistory'] }));
        expect(screen.getByText('Details of this answer')).toBeVisible();
        expect(screen.getAllByTestId('chat-error-retry')).toHaveLength(1);
        expect(screen.queryByTestId('msg-retry-btn')).not.toBeInTheDocument();
        expect(screen.queryByText(/1 tool/)).not.toBeInTheDocument();
        await userEvent.click(screen.getByTestId('chat-error-retry'));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('keeps an account problem readable and offers no Try again (it would fail the same way)', () => {
        renderFailed(failed({ content: 'You have reached your monthly Chat message limit (100 messages).' }));
        expect(screen.getByText('Monthly Message Limit Reached')).toBeVisible();
        expect(screen.getByText('You have reached your monthly Chat message limit (100 messages).')).toBeVisible();
        expect(screen.queryByTestId('chat-error-retry')).not.toBeInTheDocument();
    });

    it('offers no Try again after actions already ran: they would run twice', () => {
        const err = 'Chat error: API error 400: invalid_request_error';
        renderFailed(failed({ content: `Done before the error: Create Issue.\n\n${err}`, errorDetail: err, completedToolCount: 1 }));
        expect(screen.getByText('Stopped after 1 action')).toBeInTheDocument();
        expect(screen.queryByTestId('chat-error-retry')).not.toBeInTheDocument();
    });

    it('still shows the answer controls under an answer that worked', () => {
        render(<MessageItem idx={1} msg={{ id: 'a2', role: 'assistant', content: 'Here is the plan.' }} allMessages={[user]} />);
        expect(screen.getByTestId('msg-thumbs-up')).toBeInTheDocument();
        expect(screen.queryByTestId('chat-error-card')).not.toBeInTheDocument();
    });
});
