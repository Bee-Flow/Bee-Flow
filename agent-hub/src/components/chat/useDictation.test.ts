/**
 * useDictation — the request it makes.
 *
 * REGRESSION (2026-09-11): the hook posted to `${API_BASE}/dictate` and every
 * recording came back "Transcription failed (404)". API_BASE carries NO `/api`
 * segment — routes mounted under `/api/*` on the server are called as
 * `${API_BASE}/api/...` (see pages/meeting-notes/lib/transcriptionsApi.js),
 * while the `/ai/*` routes are called without it. The two conventions live side
 * by side, so the path is worth pinning rather than remembering.
 */

import { StrictMode } from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const authFetch = vi.fn();
vi.mock('../../utils/helpers', () => ({
    API_BASE: 'https://beeflow.test',
    authFetch: (...args: Parameters<typeof authFetch>) => authFetch(...args),
}));

const { default: useDictation } = await import('./useDictation');

function okResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
}

describe('useDictation', () => {
    beforeEach(() => { authFetch.mockReset(); });

    it('posts to /api/dictate — the prefix whose absence caused the 404', async () => {
        authFetch.mockResolvedValue(okResponse({ text: 'hallo daar' }));
        const onText = vi.fn();
        const { result } = renderHook(() => useDictation({ onText }));

        // Drive the private transcribe path the way onstop does, without
        // needing a real MediaRecorder in jsdom.
        await act(async () => {
            await result.current.__test_transcribe(new Blob([new Uint8Array(4000)], { type: 'audio/webm' }));
        });

        expect(authFetch).toHaveBeenCalledTimes(1);
        const [url, options] = authFetch.mock.calls[0];
        expect(url).toBe('https://beeflow.test/api/dictate');
        expect(url).not.toBe('https://beeflow.test/dictate');
        expect(options.method).toBe('POST');
        expect(options.body).toBeInstanceOf(FormData);
        expect(options.body.get('audio')).toBeTruthy();
        await waitFor(() => expect(onText).toHaveBeenCalledWith('hallo daar'));
    });

    it('a clip too short to be speech is never sent', async () => {
        const { result } = renderHook(() => useDictation({ onText: vi.fn() }));
        await act(async () => {
            await result.current.__test_transcribe(new Blob([new Uint8Array(10)], { type: 'audio/webm' }));
        });
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('surfaces the server error text rather than a bare status', async () => {
        authFetch.mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: 'Speech recognition is not available.' }) });
        const { result } = renderHook(() => useDictation({ onText: vi.fn() }));
        await act(async () => {
            await result.current.__test_transcribe(new Blob([new Uint8Array(4000)], { type: 'audio/webm' }));
        });
        await waitFor(() => expect(result.current.error).toBe('Speech recognition is not available.'));
        expect(result.current.state).toBe('idle');
    });

    it('an empty transcript is reported, not silently appended', async () => {
        authFetch.mockResolvedValue(okResponse({ text: '   ' }));
        const onText = vi.fn();
        const { result } = renderHook(() => useDictation({ onText }));
        await act(async () => {
            await result.current.__test_transcribe(new Blob([new Uint8Array(4000)], { type: 'audio/webm' }));
        });
        await waitFor(() => expect(result.current.error).toBe('No speech detected.'));
        expect(onText).not.toHaveBeenCalled();
    });
});

describe('dictation lifecycle', () => {
    const stopTrack = vi.fn();
    const media = { getTracks: () => [{ stop: stopTrack }] };
    const getUserMedia = vi.fn();
    class Recorder {
        static latest: Recorder;
        state = 'inactive';
        onstop: (() => void) | null = null;
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        static isTypeSupported() { return true; }
        start() { Recorder.latest = this; this.state = 'recording'; }
        stop() {
            this.state = 'inactive';
            this.ondataavailable?.({ data: new Blob([new Uint8Array(3000)]) });
            this.onstop?.();
        }
    }
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
        vi.stubGlobal('MediaRecorder', Recorder);
        getUserMedia.mockResolvedValue(media);
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('releases a microphone granted after the field disappeared', async () => {
        const { result, unmount } = renderHook(() => useDictation());
        let starting: Promise<void>;
        act(() => { starting = result.current.start(); });
        unmount();
        await act(async () => { await starting; });
        expect(stopTrack).toHaveBeenCalledOnce();
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('discards the recording on cancellation and while navigating away', async () => {
        const { result, unmount } = renderHook(() => useDictation());
        await act(() => result.current.start());
        act(() => { result.current.cancel(); });
        expect(result.current.state).toBe('idle');
        await act(() => result.current.start());
        unmount();
        Recorder.latest.stop();
        expect(stopTrack).toHaveBeenCalledTimes(2);
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('inserts into the latest field even when the value changed while recording', async () => {
        authFetch.mockResolvedValue(okResponse({ text: 'extra' }));
        const first = vi.fn(), latest = vi.fn();
        const { result, rerender } = renderHook(({ onText }) => useDictation({ onText }), {
            initialProps: { onText: first }, wrapper: StrictMode,
        });
        await act(() => result.current.start());
        rerender({ onText: latest });
        await act(async () => { result.current.stop(); });
        expect(first).not.toHaveBeenCalled();
        expect(latest).toHaveBeenCalledWith('extra');
        expect(stopTrack).toHaveBeenCalledOnce();
    });
});
