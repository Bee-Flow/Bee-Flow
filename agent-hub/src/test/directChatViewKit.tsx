/**
 * DirectChatView rendered whole in a test: the props the hub passes, with
 * spies for every callback, and the network answering every read with an
 * empty object.
 */
import { render } from '@testing-library/react';
import { createElement, type ComponentProps } from 'react';
import { afterEach, beforeEach, vi, type MockInstance } from 'vitest';
import DirectChatView from '@/AgentHub/DirectChatView';
import { queryWrapper } from './queryWrapper';

export type DirectChatViewProps = ComponentProps<typeof DirectChatView>;

/** The hub's props for a direct chat holding `messages`. */
export function directChatViewProps(messages: DirectChatViewProps['messages'], conversation: DirectChatViewProps['currentDirectConversation'] = { id: 'c1' }): DirectChatViewProps {
    return {
        isMobile: false, setSidebarOpen: vi.fn(), user: { id: 'u1', name: 'Lid Testkantoor', betaFeatures: [] },
        conversationStarted: messages.length > 0,
        sidePanelDocumentId: null, openDocumentInSidePanel: vi.fn(), closeDocumentPanel: vi.fn(),
        canUseWebpagesSide: false, sidePanelWebpageId: null, closeWebpagePanel: vi.fn(),
        webpagePickerOpen: false, setWebpagePickerOpen: vi.fn(), openWebpageInSidePanel: vi.fn(),
        coworkMode: 'chat', setCoworkMode: vi.fn(),
        messagesContainerRef: { current: null }, messagesEndRef: { current: null }, shouldForceScrollRef: { current: false },
        messages, chatInput: '', setChatInput: vi.fn(), sendMessage: vi.fn(), stopGenerating: vi.fn(), isLoading: false,
        modelTiers: {}, selectedTier: 'auto', setSelectedTier: vi.fn(),
        activeSkillIds: [], handleToggleSkill: vi.fn(), handleVoiceTurnComplete: vi.fn(),
        directSessionSkills: [], directActivatedSessionSkillIds: [], directCompletedSessionSkillIds: [],
        currentDirectConversation: conversation, directChatKbs: null, directChatKBIds: [], setDirectChatKBIds: vi.fn(),
        attachedWebpageSelection: null, clearWebpageSelection: vi.fn(), setAttachedWebpageSelection: vi.fn(),
        retryMessage: vi.fn(), editAndRegenerate: vi.fn(), renderSidePanels: () => null, onLeaveActiveProject: vi.fn(),
    };
}

export function renderDirectChatView(props: DirectChatViewProps) {
    return render(createElement(DirectChatView, props), { wrapper: queryWrapper() });
}

/** Every fetch answers 200 with `{}` for the duration of each test. */
export function stubEmptyFetch() {
    let spy: MockInstance<typeof fetch>;
    beforeEach(() => {
        // A bare answer, no headers: the readers take it as "nothing there".
        const answer: Pick<Response, 'ok' | 'status' | 'json' | 'text'> = { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer as Response);
    });
    afterEach(() => { spy.mockRestore(); });
}
