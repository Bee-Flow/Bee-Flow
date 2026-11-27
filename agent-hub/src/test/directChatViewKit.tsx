/**
 * DirectChatView rendered whole in a test: the props the hub passes, with
 * spies for every callback, and the network answering every read with an
 * empty object.
 */
import { render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, vi, type MockInstance } from 'vitest';
import DirectChatViewJs from '@/AgentHub/DirectChatView';
import { queryWrapper } from './queryWrapper';

// The view has a long prop list; a test overrides the few it is about.
const DirectChatView = DirectChatViewJs as unknown as React.ComponentType<Record<string, unknown>>;

/** The hub's props for a direct chat holding `messages`. */
export function directChatViewProps(messages: unknown[], conversation: Record<string, unknown> = { id: 'c1' }): Record<string, unknown> {
    return {
        isMobile: false, setSidebarOpen: vi.fn(), user: { id: 'u1', name: 'Lid Testkantoor', betaFeatures: [] },
        conversationStarted: messages.length > 0,
        openDocumentInSidePanel: vi.fn(), canUseWebpagesSide: false, sidePanelWebpageId: null,
        webpagePickerOpen: false, setWebpagePickerOpen: vi.fn(), openWebpageInSidePanel: vi.fn(),
        messagesContainerRef: { current: null }, messagesEndRef: { current: null }, shouldForceScrollRef: { current: false },
        messages, chatInput: '', setChatInput: vi.fn(), sendMessage: vi.fn(), stopGenerating: vi.fn(), isLoading: false,
        modelTiers: null, selectedTier: 'auto', setSelectedTier: vi.fn(),
        activeSkillIds: [], handleToggleSkill: vi.fn(), handleVoiceTurnComplete: vi.fn(),
        directSessionSkills: [], directActivatedSessionSkillIds: [], directCompletedSessionSkillIds: [],
        currentDirectConversation: conversation, directChatKbs: null, directChatKBIds: [], setDirectChatKBIds: vi.fn(),
        attachedWebpageSelection: null, clearWebpageSelection: vi.fn(), setAttachedWebpageSelection: vi.fn(),
        retryMessage: vi.fn(), editAndRegenerate: vi.fn(), renderSidePanels: () => null,
    };
}

export function renderDirectChatView(props: Record<string, unknown>) {
    return render(<DirectChatView {...props} />, { wrapper: queryWrapper() });
}

/** Every fetch answers 200 with `{}` for the duration of each test. */
export function stubEmptyFetch() {
    let spy: MockInstance<typeof fetch>;
    beforeEach(() => {
        spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (
            { ok: true, status: 200, json: async () => ({}), text: async () => '' } as unknown as Response
        ));
    });
    afterEach(() => { spy.mockRestore(); });
}
