import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '@/utils/scopedStorage';
import useChatEngine from '@/hooks/useChatEngine';
import { placeQuestionKeeper } from '@/utils/questionKeeper';
import useUnsentQuestion from './useUnsentQuestion';

/**
 * A panel's Ask Bee chat closed while Bee answers: the answer is finished in
 * the background. Opened again before it is done, the panel must not offer the
 * question back as if it was never sent; when that answer fails, it does.
 */

/** A stream the test feeds by hand. */
function openStream() {
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({ start(c) { ctrl = c; } });
    return {
        response: new Response(body),
        push: (frame: string) => ctrl?.enqueue(new TextEncoder().encode(frame)),
        end: () => ctrl?.close(),
        fail: () => ctrl?.error(new TypeError('network error')),
    };
}

const PLACE = 'document:d1';
const QUESTION = 'Shorten the second paragraph';

function usePanelChat() {
    const { keeper, unsent } = useUnsentQuestion(PLACE);
    const engine = useChatEngine({ questionKeeper: keeper, directMode: { enabled: true }, currentConversation: { id: 'c1' }, getMemoryLock: () => null });
    return { unsent, engine };
}

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
    sessionStorage.clear();
    scopedStorage.setCurrentUser('u1');
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

async function askThenClose() {
    const stream = openStream();
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => stream.response);
    const panel = renderHook(usePanelChat);
    let turn: Promise<void> = Promise.resolve();
    act(() => { turn = panel.result.current.engine.sendMessage(QUESTION); });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    await act(async () => { stream.push('event: content\ndata: {"text":"Working on"}\n\n'); });
    panel.unmount();
    return { stream, turn };
}

describe('useUnsentQuestion: a question Bee is still answering', () => {
    it('is not offered back when the panel opens again before the answer is done', async () => {
        const { stream, turn } = await askThenClose();
        const reopened = renderHook(usePanelChat);
        expect(reopened.result.current.unsent).toBe('');
        await act(async () => { stream.push('event: done\ndata: {"conversationId":"c1"}\n\n'); stream.end(); await turn; });
        reopened.unmount();
        expect(renderHook(usePanelChat).result.current.unsent).toBe('');
    });

    it('is offered back when that answer fails', async () => {
        const { stream, turn } = await askThenClose();
        await act(async () => { stream.fail(); await turn; });
        expect(renderHook(usePanelChat).result.current.unsent).toBe(QUESTION);
    });

    it('is offered back after a reload left it unanswered', () => {
        placeQuestionKeeper(PLACE).remember(QUESTION);
        fetchSpy = vi.spyOn(globalThis, 'fetch');
        expect(renderHook(usePanelChat).result.current.unsent).toBe(QUESTION);
    });
});
