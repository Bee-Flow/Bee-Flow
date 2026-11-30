import { renderHook } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { storedStart, startFromLastUsed, useRememberLastChat } from './useHubStartup';

// Where the hub opens when the address names no chat. With nothing stored,
// the composer (direct chat) — never the empty "pick an agent" screen. What
// the person opened last is also kept on the server for a new browser.

// The network is the seam: what reaches the server is the body of each POST /ai/user-settings.
let calls: RecordedCall[] = [];
const savedChats = () => calls
    .filter((c) => c.method === 'POST' && c.url.includes('/ai/user-settings'))
    .map((c) => (c.body as { lastUsedChat?: unknown }).lastUsedChat);

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    calls = stubRecordingFetch(() => jsonResponse({ success: true }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('storedStart', () => {
    it('opens the composer when nothing is stored, and says the server may know more', () => {
        expect(storedStart()).toEqual({ agentId: null, direct: true, known: false });
    });

    it('opens the last agent when that is what was used last', () => {
        scopedStorage.setItem('lastUsedMode', 'agent');
        scopedStorage.setItem('lastUsedAgentId', 'ag1');
        expect(storedStart()).toEqual({ agentId: 'ag1', direct: false, known: true });
    });

    it('opens the composer after a direct chat', () => {
        scopedStorage.setItem('lastUsedMode', 'direct-chat');
        expect(storedStart()).toEqual({ agentId: null, direct: true, known: true });
    });

    it('keeps an explicitly chosen start agent', () => {
        scopedStorage.setItem('defaultAgentMode', 'specific');
        scopedStorage.setItem('defaultAgentId', 'ag2');
        expect(storedStart()).toEqual({ agentId: 'ag2', direct: false, known: true });
    });

    it('falls back to the composer for a chosen start agent that is not set', () => {
        scopedStorage.setItem('defaultAgentMode', 'specific');
        expect(storedStart().direct).toBe(true);
    });
});

describe('startFromLastUsed', () => {
    it('reads the server copy', () => {
        expect(startFromLastUsed({ mode: 'agent', agentId: 'ag3' })).toEqual({ agentId: 'ag3', direct: false, known: true });
        expect(startFromLastUsed({ mode: 'direct-chat', agentId: null })).toEqual({ agentId: null, direct: true, known: true });
        expect(startFromLastUsed({ mode: 'agent', agentId: null }).direct).toBe(true);
        expect(startFromLastUsed(null).direct).toBe(true);
    });
});

describe('useRememberLastChat', () => {
    it('stores the chat on screen on the server once per change', () => {
        const { rerender } = renderHook(({ agentId, direct }) => useRememberLastChat(agentId, direct), {
            initialProps: { agentId: null as string | null, direct: false },
        });
        expect(savedChats()).toEqual([]);
        rerender({ agentId: null, direct: true });
        rerender({ agentId: null, direct: true });
        rerender({ agentId: 'ag1', direct: false });
        expect(savedChats()).toEqual([{ mode: 'direct-chat', agentId: null }, { mode: 'agent', agentId: 'ag1' }]);
    });

    it('does not store what the server already has from this browser', () => {
        scopedStorage.setItem('lastUsedChatSynced', JSON.stringify({ mode: 'direct-chat', agentId: null }));
        const { rerender } = renderHook(({ direct }) => useRememberLastChat(null, direct), { initialProps: { direct: false } });
        rerender({ direct: true });
        expect(savedChats()).toEqual([]);
    });

    it('does not store the state the hub mounts with', () => {
        renderHook(() => useRememberLastChat(null, true));
        expect(savedChats()).toEqual([]);
    });
});
