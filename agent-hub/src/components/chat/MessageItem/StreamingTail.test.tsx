import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partial } from '@/test/mocks';
import MessageContentBody from './MessageContentBody';
import { QUIET_MS } from './StreamingTail';
import type { ChatMessage } from './messageTypes';

/**
 * Under an answer that is being written: once text has streamed and then stands still (a later tool round, the
 * model thinking), the bottom of the message says what is going on.
 */
const body = (msg: Partial<ChatMessage>) => (
    <MessageContentBody msg={partial<ChatMessage>({ id: 'a1', role: 'assistant', ...msg })} reasoningVisible sessionSkills={[]} />
);
const runningEdit = { name: 'office_edit', args: { file: { name: 'Budget.xlsx' }, operations: [{ op: 'set_cells' }] }, status: 'running' };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('the line under a streaming answer', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('says which step is running once the text has stood still for a moment', () => {
        render(body({ content: 'I will look that up.', isStreaming: true, toolHistory: [runningEdit] }));
        expect(screen.getByTestId('streaming-tail')).toBeTruthy();
        expect(screen.queryByTestId('streaming-tail-step')).toBeNull();
        wait(QUIET_MS + 50);
        expect(screen.getByTestId('streaming-tail-step').textContent).toContain('Budget.xlsx');
    });

    it('goes the moment text flows again, and its place stays', () => {
        const { rerender } = render(body({ content: 'One.', isStreaming: true, toolHistory: [runningEdit] }));
        wait(QUIET_MS + 50);
        expect(screen.getByTestId('streaming-tail-step')).toBeTruthy();
        rerender(body({ content: 'One. Two.', isStreaming: true, toolHistory: [runningEdit] }));
        expect(screen.queryByTestId('streaming-tail-step')).toBeNull();
        expect(screen.getByTestId('streaming-tail')).toBeTruthy();
    });

    it('between steps says that the answer is being written', () => {
        render(body({ content: 'One.', isStreaming: true, toolHistory: [{ name: 'agent_search', args: {}, status: 'done' }] }));
        wait(QUIET_MS + 50);
        expect(screen.getByTestId('streaming-tail').textContent).toContain('Writing the answer');
    });

    it('is not there under a finished answer', () => {
        render(body({ content: 'Done.', isStreaming: false, toolHistory: [{ name: 'agent_search', args: {}, status: 'done' }] }));
        expect(screen.queryByTestId('streaming-tail')).toBeNull();
    });
});
