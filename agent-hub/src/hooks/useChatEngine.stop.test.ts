import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import { peekUnsentQuestion } from '../utils/unsentQuestion';
import useChatEngine from './useChatEngine';

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
    sessionStorage.clear();
    scopedStorage.setCurrentUser('u1');
    // An answer that is being written and never ends on its own.
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Response(new ReadableStream<Uint8Array>({
        start(c) {
            c.enqueue(new TextEncoder().encode('event: content\ndata: {"text":"The reproductive role of the"}\n\n'));
            (init?.signal as AbortSignal | undefined)?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
    })));
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

describe('stopping an answer', () => {
    it('marks the cut-off answer as stopped and lets go of the question', async () => {
        const { result } = renderHook(() => useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null }));
        act(() => { void result.current.sendMessage('Explain the bee'); });
        await waitFor(() => expect(result.current.messages.some(m => m.role === 'assistant' && m.content)).toBe(true));
        expect(peekUnsentQuestion()).toBe('Explain the bee');

        act(() => result.current.stopGenerating());

        const answer = result.current.messages.find(m => m.role === 'assistant');
        expect(answer).toMatchObject({ stopped: true, isStreaming: false });
        expect(answer?.content).toContain('reproductive role');
        expect(peekUnsentQuestion()).toBe('');
    });
});
