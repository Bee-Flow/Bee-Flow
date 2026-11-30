import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import useChatEngine from './useChatEngine';

/**
 * Another chat takes the screen while an answer streams (another agent, another
 * conversation, a new chat): the running turn lets go. The composer is free at
 * once, and the old turn's late `done` neither names its conversation in the
 * chat on screen nor touches its messages.
 */

/** A stream the test feeds by hand: `push` an SSE frame, `end` it. */
function openStream() {
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({ start(c) { ctrl = c; } });
    return {
        response: new Response(body),
        push: (frame: string) => ctrl?.enqueue(new TextEncoder().encode(frame)),
        end: () => ctrl?.close(),
    };
}

const DONE_STREAM = 'event: content\ndata: {"text":"Hi."}\n\nevent: done\ndata: {"conversationId":"conv-b"}\n\n';

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

describe('useChatEngine: detachTurn', () => {
    it('frees the composer and ignores the old turn\'s late done', async () => {
        const first = openStream();
        fetchSpy = vi.spyOn(globalThis, 'fetch')
            .mockImplementationOnce(async () => first.response)
            .mockImplementation(async () => new Response(DONE_STREAM));
        const onConversationCreated = vi.fn();
        const { result } = renderHook(() => useChatEngine({
            selectedAgent: { id: 'agent-a' },
            currentConversation: { id: null },
            onConversationCreated,
        }));

        let firstTurn: Promise<void> = Promise.resolve();
        act(() => { firstTurn = result.current.sendMessage('A long question'); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
        await act(async () => { first.push('event: content\ndata: {"text":"Part of"}\n\n'); });
        expect(result.current.isLoading).toBe(true);

        // Agent B takes the screen.
        act(() => {
            result.current.detachTurn();
            result.current.setMessages([]);
        });
        expect(result.current.isLoading).toBe(false);

        // Agent A's answer finishes after the switch.
        await act(async () => {
            first.push('event: content\ndata: {"text":" the answer"}\n\n');
            first.push('event: done\ndata: {"conversationId":"conv-a"}\n\n');
            first.end();
            await firstTurn;
        });
        expect(onConversationCreated).not.toHaveBeenCalled();
        expect(result.current.messages).toEqual([]);
        expect(result.current.isLoading).toBe(false);

        // The new chat sends straight away, and its own done is honoured.
        await act(async () => { await result.current.sendMessage('A question for B'); });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(onConversationCreated).toHaveBeenCalledWith('conv-b');
        expect(result.current.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    });
});
