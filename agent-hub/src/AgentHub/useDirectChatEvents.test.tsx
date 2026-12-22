// "Open result in chat" from the bell (./useDirectChatEvents.ts) works from every page: the page on screen is left first,
// then the chat holds the result.
import { render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setDemoTransport } from '@/utils/helpers';
import { setCurrentUser } from '@/utils/scopedStorage';
import type { ChatMessage } from '../hooks/useChatEngine/types';
import useDirectChatEvents from './useDirectChatEvents';

afterEach(() => { setCurrentUser(null); setDemoTransport(null); });

function hub() {
    const order: string[] = [];
    let messages: ChatMessage[] = [];
    const nothing = vi.fn();
    const resetChatContext = vi.fn();
    const setCurrentDirectConversation = vi.fn();
    const setNotebookContent = vi.fn();
    const setNotebookLinkedId = vi.fn();
    const resolved = vi.fn(() => Promise.resolve());
    const Hub = () => {
        useDirectChatEvents({
            setChatHistoryMode: nothing, isMobile: false, setSidebarOpen: nothing, setDirectChatMode: nothing, setSelectedAgent: nothing,
            setCurrentConversation: nothing, setCurrentDirectConversation, resetChatContext,
            setMessages: (next) => { messages = typeof next === 'function' ? next(messages) : next; order.push(`messages ${messages.length}`); },
            setNotebookContent, setNotebookSelection: nothing, setShowNotebook: nothing, setNotebookLinkedId,
            updateDirectChatUrl: () => { order.push('address'); }, loadDirectConversations: resolved, loadModelTiers: resolved, selectConversation: resolved,
            showChat: () => { order.push('page left'); },
        });
        return null;
    };
    render(<Hub />);
    return { order, resetChatContext, setCurrentDirectConversation, setNotebookContent, setNotebookLinkedId, shown: () => messages.map((m) => m.content) };
}

it('leaves the page on screen, then shows the result in a chat', async () => {
    const { order, shown } = hub();
    window.dispatchEvent(new CustomEvent('openDirectChatWithContext', { detail: { title: 'Nightly import', content: 'All 12 rows imported.', surface: 'automation' } }));
    await waitFor(() => expect(shown()).toContain('All 12 rows imported.'));
    expect(order[0]).toBe('page left');
    expect(order.indexOf('page left')).toBeLessThan(order.indexOf('address'));
});

it('a result without text opens nothing and leaves the page alone', () => {
    const { order } = hub();
    window.dispatchEvent(new CustomEvent('openDirectChatWithContext', { detail: { title: 'Nightly import', content: '' } }));
    expect(order).toEqual([]);
});

it('clears the previous notebook and direct chat when a result seeds a fresh agent conversation', async () => {
    setDemoTransport(async () => Response.json({ id: 'agent-one', name: 'Test agent' }));
    const state = hub();
    window.dispatchEvent(new CustomEvent('openDirectChatWithContext', {
        detail: { title: 'Result', content: 'Ready', agentId: 'agent-one' },
    }));
    await waitFor(() => expect(state.shown()).toContain('Ready'));
    expect(state.order).not.toContain('address');
    expect(state.resetChatContext).toHaveBeenCalledOnce();
    expect(state.setCurrentDirectConversation).toHaveBeenCalledWith(null);
    expect(state.setNotebookContent).toHaveBeenCalledWith('');
    expect(state.setNotebookLinkedId).toHaveBeenCalledWith(null);
});
