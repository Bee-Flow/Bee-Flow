import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useComposerCreateActions } from '../components/shell/composerCreateActions';
import { queryWrapper } from '../test/queryWrapper';
import DirectChatViewJs from './DirectChatView';

/**
 * The chat home has no Chat/Cowork toggle and no "Documents" or "Webpage"
 * pills in its header (proposal 3.1): what they did is handed to the
 * composer's plus menu through useComposerCreateActions. The composer is
 * stubbed with one that shows what it was offered.
 */
vi.mock('../components/chat/InputArea', () => ({
    default: function ComposerStub() {
        const actions = useComposerCreateActions();
        return (
            <div data-testid="composer-stub">
                {actions?.cowork && <span>offers cowork</span>}
                {actions?.document && <span>offers documents</span>}
                {actions?.webpage && <span>offers webpages</span>}
            </div>
        );
    },
}));
vi.mock('../components/chat/DirectChatWelcome', () => ({ default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div> }));

const DirectChatView = DirectChatViewJs as unknown as React.ComponentType<Record<string, unknown>>;

function renderView(extra: Record<string, unknown> = {}) {
    const props = {
        isMobile: false, setSidebarOpen: vi.fn(), user: { id: 'u1' },
        conversationStarted: false, coworkMode: 'chat', setCoworkMode: vi.fn(), inCoworkMode: false,
        sidePanelDocumentId: null, openDocumentInSidePanel: vi.fn(), closeDocumentPanel: vi.fn(),
        canUseWebpagesSide: true, sidePanelWebpageId: null, closeWebpagePanel: vi.fn(), openWebpageInSidePanel: vi.fn(),
        messagesContainerRef: { current: null }, messagesEndRef: { current: null }, shouldForceScrollRef: { current: false },
        messages: [], chatInput: '', setChatInput: vi.fn(), sendMessage: vi.fn(), stopGenerating: vi.fn(), isLoading: false,
        modelTiers: null, selectedTier: 'auto', setSelectedTier: vi.fn(),
        activeSkillIds: [], handleToggleSkill: vi.fn(), handleVoiceTurnComplete: vi.fn(), coworkComposer: null,
        directSessionSkills: [], directActivatedSessionSkillIds: [], directCompletedSessionSkillIds: [],
        currentDirectConversation: null, directChatKbs: null, directChatKBIds: [], setDirectChatKBIds: vi.fn(),
        attachedWebpageSelection: null, clearWebpageSelection: vi.fn(), setAttachedWebpageSelection: vi.fn(),
        retryMessage: vi.fn(), editAndRegenerate: vi.fn(), renderSidePanels: () => null,
        onIncognitoChange: vi.fn(),
        ...extra,
    };
    return render(<DirectChatView {...props} />, { wrapper: queryWrapper() });
}

describe('the chat home header', () => {
    it('has no Chat/Cowork toggle and no Documents or Webpage pills', () => {
        renderView();
        expect(screen.queryByRole('button', { name: /^Documents$/ })).toBeNull();
        expect(screen.queryByText(/Webpage/)).toBeNull();
        expect(screen.queryByRole('radiogroup')).toBeNull();
        expect(screen.queryByRole('button', { name: /^Cowork$/ })).toBeNull();
    });

    it('hands what they did to the composer\'s plus menu', () => {
        renderView();
        expect(screen.getByText('offers cowork')).toBeTruthy();
        expect(screen.getByText('offers documents')).toBeTruthy();
        expect(screen.getByText('offers webpages')).toBeTruthy();
    });

    it('offers no Cowork and no side panels in an incognito chat', () => {
        renderView({ incognito: true });
        expect(screen.queryByText('offers cowork')).toBeNull();
        expect(screen.queryByText('offers documents')).toBeNull();
        expect(screen.queryByText('offers webpages')).toBeNull();
    });
});
