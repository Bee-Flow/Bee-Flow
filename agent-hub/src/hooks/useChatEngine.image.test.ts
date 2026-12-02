import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import useChatEngine from './useChatEngine';
import { markImageRequest, takeImageRequest } from './useChatEngine/imageRequest';

/**
 * The composer's Image switch in the chat engine: a message sent with it on asks for an image on the wire, and asks
 * again when it is regenerated or edited and resent; a regenerate or an edit while the switch is on asks for one too.
 * Everything else goes out with `createImage: false`.
 */

const sse = () => new Response(new ReadableStream<Uint8Array>({
    start(c) {
        ['event: content\ndata: {"text":"Here."}\n\n', 'event: done\ndata: {}\n\n'].forEach(e => c.enqueue(new TextEncoder().encode(e)));
        c.close();
    },
}));

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    takeImageRequest();
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => sse());
});
afterEach(() => {
    fetchSpy.mockRestore();
    scopedStorage.setCurrentUser(null);
});

const bodyOf = (call: number) => JSON.parse(String((fetchSpy.mock.calls[call][1] as RequestInit).body));

async function firstTurn(image: boolean) {
    const { result } = renderHook(() => useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null }));
    if (image) markImageRequest();
    await act(async () => { await result.current.sendMessage('a bee on a sunflower'); });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    return result;
}

describe('the Image switch through the chat engine', () => {
    it('a message sent with Image on asks for an image, and its regenerate asks again', async () => {
        const result = await firstTurn(true);
        expect(bodyOf(0)).toMatchObject({ message: 'a bee on a sunflower', createImage: true });
        expect(result.current.messages[0]).toMatchObject({ role: 'user', createImage: true });

        act(() => { result.current.retryMessage(1); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ message: 'a bee on a sunflower', createImage: true });
    });

    it('an edited and resent image message asks for an image again', async () => {
        const result = await firstTurn(true);
        act(() => { result.current.editAndRegenerate(0, 'a bee on a tulip'); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ message: 'a bee on a tulip', createImage: true });
    });

    it('a regenerate or an edit while the switch is on asks for an image, for a message sent without it', async () => {
        const result = await firstTurn(false);
        expect(bodyOf(0)).toMatchObject({ createImage: false });
        expect(result.current.messages[0].createImage).toBeUndefined();

        act(() => { result.current.retryMessage(1, undefined, { createImage: true }); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ createImage: true });
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        act(() => { result.current.editAndRegenerate(0, 'a bee on a tulip', { createImage: true }); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
        expect(bodyOf(2)).toMatchObject({ createImage: true });
    });

    it('with the switch off, a regenerate of a plain message stays a plain message', async () => {
        const result = await firstTurn(false);
        act(() => { result.current.retryMessage(1); });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
        expect(bodyOf(1)).toMatchObject({ createImage: false });
    });
});
