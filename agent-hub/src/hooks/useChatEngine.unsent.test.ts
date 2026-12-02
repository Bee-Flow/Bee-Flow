import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import { peekUnsentProject, peekUnsentQuestion } from '../utils/unsentQuestion';
import useChatEngine from './useChatEngine';

/**
 * The question of a turn is not stored by the server until the answer is, so
 * the engine keeps it for the tab until then: a stream that dies mid-turn (a
 * reload while the privacy question is open) must not lose it.
 */

const sse = (events: string[], end: 'close' | 'error') => new Response(new ReadableStream<Uint8Array>({
    start(c) {
        events.forEach(e => c.enqueue(new TextEncoder().encode(e)));
        if (end === 'close') c.close(); else c.error(new TypeError('network error'));
    },
}));

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
    sessionStorage.clear();
    scopedStorage.setCurrentUser('u1');
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

async function ask(stream: () => Response, text = 'What is the notice period for Anna Jansen?') {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => stream());
    const { result } = renderHook(() => useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null }));
    await act(async () => { await result.current.sendMessage(text); });
    return result;
}

describe('the question of a turn that is not answered yet', () => {
    it('is kept when the stream ends before the answer is done', async () => {
        await ask(() => sse(['event: conversation_created\ndata: {"conversationId":"c1"}\n\n'], 'error'));
        expect(peekUnsentQuestion()).toBe('What is the notice period for Anna Jansen?');
    });

    it('is kept with the project of a private chat started in one', async () => {
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => sse([], 'error'));
        const { result } = renderHook(() => useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null, activeProject: { id: 'p7' } as never }));
        await act(async () => { await result.current.sendMessage('Question in a project'); });
        expect(peekUnsentQuestion()).toBe('Question in a project');
        expect(peekUnsentProject()).toBe('p7');
    });

    it('is let go once the answer is done', async () => {
        await ask(() => sse([
            'event: content\ndata: {"text":"Two months."}\n\n',
            'event: done\ndata: {"conversationId":"c1"}\n\n',
        ], 'close'));
        expect(peekUnsentQuestion()).toBe('');
    });

    it('is never written for an incognito turn', async () => {
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => sse([], 'error'));
        const { result } = renderHook(() => useChatEngine({
            directMode: { enabled: true }, getMemoryLock: () => null, incognito: { sessionId: '0f8e7d6c-5b4a-4321-8fed-cba987654321' },
        }));
        await act(async () => { await result.current.sendMessage('secret'); });
        expect(peekUnsentQuestion()).toBe('');
    });
});
