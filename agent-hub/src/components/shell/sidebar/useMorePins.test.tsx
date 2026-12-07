import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import scopedStorage from '@/utils/scopedStorage';
import { PINNED, withLeaf } from './menuLayout';
import { useMenuLayout } from './useMenuLayout';
import { useMorePins } from './useMorePins';

/** A person's own menu, and the places of More in it: theirs, on every device. */
let stored: { menuPins?: unknown; menuLayout?: unknown };
let calls: RecordedCall[];
const saved = () => calls.filter((c) => c.method === 'POST').map((c) => c.body);
const open = () => renderHook(() => useMorePins(), { wrapper: queryWrapper() });
const place = (id: string) => ({ kind: 'place', id });

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    stored = { menuPins: null, menuLayout: null };
    calls = stubRecordingFetch(() => jsonResponse(stored));
    return () => vi.unstubAllGlobals();
});

describe('useMorePins', () => {
    it('starts with nothing kept', async () => {
        const { result } = open();
        await waitFor(() => expect(calls.length).toBeGreaterThan(0));
        expect(result.current.pins).toEqual([]);
    });

    it('starts someone who never arranged their menu from the places they kept before', async () => {
        stored = { menuPins: ['learning', 'apps'], menuLayout: null };
        const { result } = open();
        await waitFor(() => expect(result.current.pins).toEqual(['learning', 'apps']));
    });

    it('shows the menu the server holds, wherever a place sits in it, also in a browser that never saw it', async () => {
        stored = { menuPins: ['forms'], menuLayout: { top: [place('apps')], pinned: [], groups: [{ id: 'g1', label: 'Handy', items: [place('tasks')] }] } };
        const { result } = open();
        await waitFor(() => expect(result.current.pins).toEqual(['apps', 'tasks']));
    });

    it('keeps a place directly in the menu and takes it out at once, and stores the menu for this person', async () => {
        const { result } = open();
        act(() => result.current.toggle('apps'));
        await waitFor(() => expect(result.current.pins).toEqual(['apps']));
        await waitFor(() => expect(saved()).toEqual([{ menuLayout: { top: [place('apps')], pinned: [], groups: [] } }]));
        act(() => result.current.toggle('apps'));
        await waitFor(() => expect(result.current.pins).toEqual([]));
        await waitFor(() => expect(saved()).toHaveLength(2));
        expect(saved()[1]).toEqual({ menuLayout: { top: [], pinned: [], groups: [] } });
    });

    it('draws this browser\'s copy before the server answered, and keeps it when the server cannot', async () => {
        // The copy of before the menu could be arranged: only places.
        scopedStorage.setItem('sidebar_more_pins', '["forms"]');
        stubRecordingFetch(() => jsonResponse({ error: 'down' }, 503));
        const { result } = open();
        expect(result.current.pins).toEqual(['forms']);
        await act(async () => { await Promise.resolve(); });
        expect(result.current.pins).toEqual(['forms']);
    });

    it('shares one menu with every reader: a change made here is seen there', async () => {
        const wrapper = queryWrapper();
        const pins = renderHook(() => useMorePins(), { wrapper });
        const menu = renderHook(() => useMenuLayout(), { wrapper });
        act(() => pins.result.current.toggle('tasks'));
        await waitFor(() => expect(menu.result.current.layout.top).toEqual([place('tasks')]));
    });

    it('changes the menu the server holds, also when the change comes before the server answered', async () => {
        // A new browser: nothing of its own yet. The server holds a menu arranged on another device.
        const handy = { id: 'g1', label: 'Handy', items: [place('forms')] };
        let answer: (response: Response) => void = () => undefined;
        calls = stubRecordingFetch((call) => (call.method === 'GET'
            ? new Promise<Response>((resolve) => { answer = resolve; })
            : jsonResponse({ success: true })));
        const { result } = open();
        await waitFor(() => expect(calls).toHaveLength(1));
        act(() => result.current.toggle('tasks'));
        await act(async () => { answer(jsonResponse({ menuPins: null, menuLayout: { top: [place('apps')], pinned: [], groups: [handy] } })); });
        await waitFor(() => expect(saved()).toHaveLength(1));
        expect(saved()[0]).toEqual({ menuLayout: { top: [place('apps'), place('tasks')], pinned: [], groups: [handy] } });
        expect(result.current.pins).toEqual(['apps', 'tasks', 'forms']);
    });
});

describe('useMenuLayout', () => {
    const openMenu = () => renderHook(() => useMenuLayout(), { wrapper: queryWrapper() });

    it('stores a kept thing with a long name under a name the server takes (at most 200 characters)', async () => {
        const { result } = openMenu();
        await waitFor(() => expect(calls.length).toBeGreaterThan(0));
        const meeting = { kind: 'meeting' as const, id: 'm1', label: 'M'.repeat(250) };
        act(() => result.current.change((now) => withLeaf(now, meeting, PINNED)));
        await waitFor(() => expect(saved()).toHaveLength(1));
        expect(saved()[0]).toEqual({ menuLayout: { top: [], pinned: [{ ...meeting, label: 'M'.repeat(200) }], groups: [] } });
    });
});
