import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as nc from '@/utils/ncDraft';
import scopedStorage from '../utils/scopedStorage';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import useHubStartup from './useHubStartup';

type StartupArgs = Parameters<typeof useHubStartup>[0];

/** The hub starting up with nothing in the address and nothing to do, but what a case asks for. */
function startup(args: Partial<StartupArgs>) {
    const noop = vi.fn();
    const asyncNoop = vi.fn(async () => undefined);
    renderHook(() => useHubStartup({
        initialAgentId: null, initialConversationId: null, initialDirectConvId: null,
        selectedAgent: null, setSelectedAgent: noop, setDirectChatMode: noop,
        setCurrentConversation: noop, setCurrentDirectConversation: noop, setSelectedTier: noop, setDirectChatKBIds: noop,
        setMessages: noop, setNotebookContent: noop, setNotebookSelection: noop, setShowNotebook: noop, setNotebookLinkedId: noop,
        openAtLatest: noop, refreshAgents: vi.fn(async () => []), loadConversations: asyncNoop, loadDirectConversations: asyncNoop,
        loadLabels: asyncNoop, loadModelTiers: asyncNoop, selectConversation: asyncNoop,
        ...args,
    }));
}

// A chat opened from its address is filed where it was filed: its project is the chat
// context again, or none, never what was left over from before.

const ROW = { id: 'd1234567-aaaa', title: 'Budget', project_id: 'p1' };

function open(adoptProject: (id: string | null) => void, row: typeof ROW | (Omit<typeof ROW, 'project_id'> & { project_id: null })) {
    stubRecordingFetch(({ url }) => {
        if (url.includes('/ai/direct/conversations/')) return jsonResponse({ ...row, messages: [], model_tier: 'auto' });
        if (url.includes('/ai/direct/conversations')) return jsonResponse([row]);
        return jsonResponse([]);
    });
    startup({ initialDirectConvId: 'd1234567', adoptProject });
}

beforeEach(() => { localStorage.clear(); scopedStorage.setCurrentUser('u1'); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('opens an empty composer for an explicit Nextcloud draft without replacing the preferred agent', async () => {
    const frame = document.createElement('iframe');
    vi.spyOn(nc, 'ncDraftSurface').mockReturnValue({ kind: 'onespace', frame, top: window });
    scopedStorage.setItem('defaultAgentMode', 'specific');
    scopedStorage.setItem('defaultAgentId', 'ag1');
    const setSelectedAgent = vi.fn();
    const setDirectChatMode = vi.fn();
    startup({ setDirectChatMode, setSelectedAgent, refreshAgents: async () => [{ id: 'ag1' }] });
    await waitFor(() => expect(setDirectChatMode).toHaveBeenCalledWith(true));
    expect(setSelectedAgent).not.toHaveBeenCalled();
    expect(scopedStorage.getItem('defaultAgentId')).toBe('ag1');
});

describe('opening a chat from its address', () => {
    it('makes the project it is filed in the chat context', async () => {
        const adoptProject = vi.fn();
        open(adoptProject, ROW);
        await waitFor(() => expect(adoptProject).toHaveBeenCalledWith('p1'));
    });

    it('clears the context for a chat that is not filed in a project', async () => {
        const adoptProject = vi.fn();
        open(adoptProject, { ...ROW, project_id: null });
        await waitFor(() => expect(adoptProject).toHaveBeenCalledWith(null));
    });
});

describe('opening an agent that is gone from its address', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    it('opens the composer and no longer names the agent in the address', async () => {
        window.history.replaceState(null, '', '/app/a/nonsense');
        stubRecordingFetch(() => jsonResponse([]));
        const setDirectChatMode = vi.fn();
        startup({ initialAgentId: 'nonsense', setDirectChatMode });
        await waitFor(() => expect(setDirectChatMode).toHaveBeenCalledWith(true));
        expect(window.location.pathname).toBe('/app');
    });
});

describe('a stored agent that starts behind a page', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    async function startBehind(path: string) {
        window.history.replaceState(null, '', path);
        stubRecordingFetch(() => jsonResponse([]));
        const loadConversations = vi.fn(async () => undefined);
        startup({ selectedAgent: { id: 'agent-123456' }, loadConversations });
        await waitFor(() => expect(loadConversations).toHaveBeenCalledWith('agent-123456'));
        // The address is written right after the agent's conversations are in.
        await new Promise((resolve) => { setTimeout(resolve, 0); });
    }

    it.each(['/app/tasks', '/app/tasks/board/t1', '/app/tasks/list/t1', '/app/projects/p1'])('keeps the address %s', async (path) => {
        await startBehind(path);
        expect(window.location.pathname).toBe(path);
    });

    it('puts the agent in the address of the bare hub', async () => {
        await startBehind('/app');
        expect(window.location.pathname).toBe('/app/a/agent-12');
    });
});
