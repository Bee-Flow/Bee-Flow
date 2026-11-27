import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { queryWrapper } from '../test/queryWrapper';
import DirectChatViewJs from './DirectChatView';

/**
 * The chat that shows its state (redesign 5.2), rendered whole with the real
 * composer: the source bar keeps a file listed for the whole chat, an answer
 * says what it was based on, a file that can no longer be used gets a notice
 * with "Add again" where it happened, and the home shows its fixed chips.
 */
const DirectChatView = DirectChatViewJs as unknown as React.ComponentType<Record<string, unknown>>;

let fetchSpy: MockInstance<typeof fetch>;
beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (
        { ok: true, status: 200, json: async () => ({}), text: async () => '' } as unknown as Response
    ));
});
afterEach(() => { fetchSpy.mockRestore(); });

function renderView(messages: unknown[], extra: Record<string, unknown> = {}) {
    const props = {
        isMobile: false, setSidebarOpen: vi.fn(), user: { id: 'u1', name: 'Lid Testkantoor', betaFeatures: [] },
        conversationStarted: messages.length > 0,
        openDocumentInSidePanel: vi.fn(), canUseWebpagesSide: false, sidePanelWebpageId: null,
        webpagePickerOpen: false, setWebpagePickerOpen: vi.fn(), openWebpageInSidePanel: vi.fn(),
        messagesContainerRef: { current: null }, messagesEndRef: { current: null }, shouldForceScrollRef: { current: false },
        messages, chatInput: '', setChatInput: vi.fn(), sendMessage: vi.fn(), stopGenerating: vi.fn(), isLoading: false,
        modelTiers: null, selectedTier: 'auto', setSelectedTier: vi.fn(),
        activeSkillIds: [], handleToggleSkill: vi.fn(), handleVoiceTurnComplete: vi.fn(),
        directSessionSkills: [], directActivatedSessionSkillIds: [], directCompletedSessionSkillIds: [],
        currentDirectConversation: { id: 'c1' }, directChatKbs: null, directChatKBIds: [], setDirectChatKBIds: vi.fn(),
        attachedWebpageSelection: null, clearWebpageSelection: vi.fn(), setAttachedWebpageSelection: vi.fn(),
        retryMessage: vi.fn(), editAndRegenerate: vi.fn(), renderSidePanels: () => null,
        ...extra,
    };
    return render(<DirectChatView {...props} />, { wrapper: queryWrapper() });
}

const FILE = { name: 'Planning.docx', type: 'application/msword', read: { state: 'read', pages: 2 } };

describe('DirectChatView: the chat shows its sources', () => {
    it('keeps a file in the source bar ten messages later, and an answer names it under Based on', () => {
        const messages: unknown[] = [{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'Gelezen.', basedOn: ['Planning.docx'] }];
        for (let i = 1; i <= 10; i++) {
            messages.push({ id: `u${i}`, role: 'user', content: `vraag ${i}` });
            messages.push({ id: `a${i}`, role: 'assistant', content: `antwoord ${i}`, basedOn: ['Planning.docx'], chatSources: [{ name: 'Planning.docx', state: 'ready' }] });
        }
        renderView(messages);
        const bar = screen.getByTestId('chat-source-bar');
        expect(within(bar).getByTestId('chat-source-chip')).toHaveTextContent('Planning.docxReady');
        expect(screen.getAllByTestId('answer-based-on').at(-1)).toHaveTextContent('Based on: Planning.docx');
    });

    it('shows the file as reading while the turn that brought it runs', () => {
        renderView([{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [{ name: 'Planning.docx', type: 'application/msword' }] }, { id: 'a0', role: 'assistant', content: '', isStreaming: true }], { isLoading: true });
        expect(screen.getByTestId('chat-source-chip')).toHaveTextContent('Reading…');
        expect(screen.getByTestId('stop-generating-button')).toBeInTheDocument();
    });

    it('says where a file stopped being usable, once, with Add again', async () => {
        const user = userEvent.setup();
        const gone = { chatSources: [{ name: 'Planning.docx', state: 'unavailable' }] };
        renderView([
            { id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'ok' },
            { id: 'u1', role: 'user', content: 'en nu?' }, { id: 'a1', role: 'assistant', content: 'hm', ...gone },
            { id: 'u2', role: 'user', content: 'nog eens' }, { id: 'a2', role: 'assistant', content: 'hm', ...gone },
        ]);
        const notices = screen.getAllByTestId('source-lost-notice');
        expect(notices).toHaveLength(1);
        expect(notices[0]).toHaveTextContent('Planning.docx can no longer be used in this chat.');
        expect(screen.getByTestId('chat-source-chip')).toHaveTextContent('No longer available');
        const input = document.querySelector('input[type="file"]') as HTMLInputElement;
        const picked = vi.spyOn(input, 'click');
        await user.click(within(notices[0]).getByRole('button', { name: 'Add again' }));
        expect(picked).toHaveBeenCalled();
    });

    it('opens the Sources drawer at a file from the source bar', async () => {
        const user = userEvent.setup();
        renderView([{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'ok' }]);
        await user.click(screen.getByTestId('chat-source-chip'));
        const drawer = await screen.findByTestId('chat-sources-drawer');
        expect(drawer.querySelector('[data-focused]')).toHaveTextContent('Planning.docx');
    });
});

describe('DirectChatView: the chat home', () => {
    it('greets, shows the composer and four chips; the image chip starts the request in the box', async () => {
        const user = userEvent.setup();
        const setChatInput = vi.fn();
        renderView([], { setChatInput, onIncognitoChange: vi.fn() });
        expect(screen.getByTestId('chat-home')).toHaveTextContent(/Good (morning|afternoon|evening), Lid\./);
        expect(screen.getByTestId('incognito-toggle')).toHaveTextContent('Incognito chat');
        expect(screen.queryByTestId('cowork-mode-toggle')).not.toBeInTheDocument();
        await user.click(screen.getByTestId('starter-chip-image'));
        expect(setChatInput).toHaveBeenCalledWith('Create an image of ');
    });

    it('the document chip opens the file picker', async () => {
        const user = userEvent.setup();
        renderView([]);
        const input = document.querySelector('input[type="file"]') as HTMLInputElement;
        const picked = vi.spyOn(input, 'click');
        await user.click(screen.getByTestId('starter-chip-document'));
        expect(picked).toHaveBeenCalled();
    });
});
