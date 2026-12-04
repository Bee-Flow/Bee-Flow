import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import scopedStorage from '@/utils/scopedStorage';
import { menuPinsOf, useMorePins } from './useMorePins';

/** The places a person keeps in their menu: theirs, on every device. */
let stored: unknown;
let calls: RecordedCall[];
const saved = () => calls.filter((c) => c.method === 'POST').map((c) => c.body);
const open = () => renderHook(() => useMorePins(), { wrapper: queryWrapper() });

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    stored = null;
    calls = stubRecordingFetch(() => jsonResponse({ menuPins: stored }));
    return () => vi.unstubAllGlobals();
});

describe('useMorePins', () => {
    it('starts with nothing kept', async () => {
        const { result } = open();
        await waitFor(() => expect(calls.length).toBeGreaterThan(0));
        expect(result.current.pins).toEqual([]);
    });

    it('shows what the server holds, also in a browser that never saw it', async () => {
        stored = ['learning', 'apps'];
        const { result } = open();
        await waitFor(() => expect(result.current.pins).toEqual(['learning', 'apps']));
    });

    it('keeps and takes out at once, and stores it for this person', async () => {
        const { result } = open();
        act(() => result.current.toggle('apps'));
        await waitFor(() => expect(result.current.pins).toEqual(['apps']));
        await waitFor(() => expect(saved()).toEqual([{ menuPins: ['apps'] }]));
        act(() => result.current.toggle('apps'));
        await waitFor(() => expect(result.current.pins).toEqual([]));
        await waitFor(() => expect(saved()).toHaveLength(2));
        expect(saved()[1]).toEqual({ menuPins: [] });
    });

    it('draws this browser\'s copy before the server answered, and keeps it when the server cannot', async () => {
        scopedStorage.setItem('sidebar_more_pins', '["forms"]');
        stubRecordingFetch(() => jsonResponse({ error: 'down' }, 503));
        const { result } = open();
        expect(result.current.pins).toEqual(['forms']);
        await act(async () => { await Promise.resolve(); });
        expect(result.current.pins).toEqual(['forms']);
    });

    it('reads a stored list defensively: places that can be kept, each once', () => {
        expect(menuPinsOf(['apps', 'help', 'admin', 'apps', 3])).toEqual(['apps']);
        // Meetings is a place of the menu itself now: an old pin of it is simply dropped.
        expect(menuPinsOf(['meetings', 'forms'])).toEqual(['forms']);
        expect(menuPinsOf('apps')).toEqual([]);
    });
});
