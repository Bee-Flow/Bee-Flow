import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import scopedStorage from '../utils/scopedStorage';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import useHubStartup from './useHubStartup';

// A chat opened from its address is filed where it was filed: its project is the chat
// context again, or none, never what was left over from before.

const ROW = { id: 'd1234567-aaaa', title: 'Budget', project_id: 'p1' };

function open(adoptProject: (id: string | null) => void, row: typeof ROW | (Omit<typeof ROW, 'project_id'> & { project_id: null })) {
    stubRecordingFetch(({ url }) => {
        if (url.includes('/ai/direct/conversations/')) return jsonResponse({ ...row, messages: [], model_tier: 'auto' });
        if (url.includes('/ai/direct/conversations')) return jsonResponse([row]);
        return jsonResponse([]);
    });
    const noop = vi.fn();
    const asyncNoop = vi.fn(async () => undefined);
    renderHook(() => useHubStartup({
        initialAgentId: null, initialConversationId: null, initialDirectConvId: 'd1234567',
        selectedAgent: null, setSelectedAgent: noop, setDirectChatMode: noop,
        setCurrentConversation: noop, setCurrentDirectConversation: noop, setSelectedTier: noop, setDirectChatKBIds: noop,
        setMessages: noop, setNotebookContent: noop, setNotebookSelection: noop, setShowNotebook: noop, setNotebookLinkedId: noop,
        openAtLatest: noop, adoptProject,
        refreshAgents: vi.fn(async () => []), loadConversations: asyncNoop, loadDirectConversations: asyncNoop,
        loadLabels: asyncNoop, loadModelTiers: asyncNoop, selectConversation: asyncNoop,
    }));
}

beforeEach(() => { localStorage.clear(); scopedStorage.setCurrentUser('u1'); });
afterEach(() => { vi.unstubAllGlobals(); });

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
        const noop = vi.fn();
        const asyncNoop = vi.fn(async () => undefined);
        const setDirectChatMode = vi.fn();
        renderHook(() => useHubStartup({
            initialAgentId: 'nonsense', initialConversationId: null, initialDirectConvId: null,
            selectedAgent: null, setSelectedAgent: noop, setDirectChatMode,
            setCurrentConversation: noop, setCurrentDirectConversation: noop, setSelectedTier: noop, setDirectChatKBIds: noop,
            setMessages: noop, setNotebookContent: noop, setNotebookSelection: noop, setShowNotebook: noop, setNotebookLinkedId: noop,
            openAtLatest: noop, refreshAgents: vi.fn(async () => []), loadConversations: asyncNoop, loadDirectConversations: asyncNoop,
            loadLabels: asyncNoop, loadModelTiers: asyncNoop, selectConversation: asyncNoop,
        }));
        await waitFor(() => expect(setDirectChatMode).toHaveBeenCalledWith(true));
        expect(window.location.pathname).toBe('/app');
    });
});
