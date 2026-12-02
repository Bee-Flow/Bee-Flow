import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import useChatEngine from './useChatEngine';
import { fileSelectionExtras, fileSelectionPayload } from '../AgentHub/sideFileTurn';
import type { ChatMessage } from './useChatEngine/types';

/**
 * A message sent with a selection in the file panel, regenerated or edited: the turn that sends it again carries the
 * same selection (the server resolves it against the latest version, as on a normal turn), and the resent message on
 * screen keeps its chips. A new message carries what the panel holds.
 */
const sse = () => new Response(new ReadableStream<Uint8Array>({
    start(c) {
        ['event: content\ndata: {"text":"Done."}\n\n', 'event: done\ndata: {}\n\n'].forEach(e => c.enqueue(new TextEncoder().encode(e)));
        c.close();
    },
}));

let fetchSpy: MockInstance<typeof fetch>;
beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => sse());
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

const bodyOf = (call: number) => JSON.parse(String((fetchSpy.mock.calls[call][1] as RequestInit).body));
const selected = { name: 'Deck.pptx', version: 2, items: [{ ref: 's2/2', slide: 2, role: 'title' }, { ref: 's3/bg', slide: 3, role: 'slide' }] };

async function firstTurn() {
    let panel: typeof selected | null = selected;
    const sideFile = () => ({ selection: panel }) as unknown as Parameters<typeof fileSelectionPayload>[0];
    const directMode = {
        enabled: true,
        getExtraPayload: (resent?: ChatMessage | null) => fileSelectionPayload(sideFile(), resent ?? null),
        getUserMessageExtras: (resent?: ChatMessage | null) => fileSelectionExtras(sideFile(), resent ?? null),
    };
    const { result } = renderHook(() => useChatEngine({ directMode, getMemoryLock: () => null }));
    await act(async () => { await result.current.sendMessage('make this bigger'); });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    panel = null; // the composer clears the selection on send
    return result;
}

describe('a file selection through a regenerate and an edit', () => {
    it('a regenerate sends the message\'s selection again, and its chips stay', async () => {
        const result = await firstTurn();
        const sent = { name: 'Deck.pptx', version: 2, items: ['s2/2', 's3/bg'] };
        expect(bodyOf(0)).toMatchObject({ fileSelection: sent });
        act(() => { result.current.retryMessage(1); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ message: 'make this bigger', fileSelection: sent });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.messages[0]).toMatchObject({ role: 'user', fileSelection: { ...sent, roles: { 's2/2': 'title', 's3/bg': 'slide' } } });
    });

    it('an edit sends the message\'s selection again with the new words', async () => {
        const result = await firstTurn();
        act(() => { result.current.editAndRegenerate(0, 'make this much bigger'); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ message: 'make this much bigger', fileSelection: { name: 'Deck.pptx', version: 2, items: ['s2/2', 's3/bg'] } });
    });
});
