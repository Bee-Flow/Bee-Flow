import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch, type DirectChatViewProps } from '../test/directChatViewKit';

/**
 * The chat that shows its state (redesign 5.2), rendered whole with the real
 * composer: "Sources (n)" at the top right keeps a file listed for the whole chat, an answer
 * says what it was based on, a file that can no longer be used gets a notice
 * with "Add again" where it happened, and the home shows its fixed chips.
 */
stubEmptyFetch();

type Messages = DirectChatViewProps['messages'];

function renderView(messages: Messages, extra: Partial<DirectChatViewProps> = {}) {
    return renderDirectChatView({ ...directChatViewProps(messages), ...extra });
}

const FILE = { name: 'Planning.docx', type: 'application/msword', read: { state: 'read', pages: 2 } };
const GONE = { chatSources: [{ name: 'Planning.docx', state: 'unavailable' as const }] };

describe('DirectChatView: the chat shows its sources', () => {
    it('keeps a file in the source bar ten messages later, and an answer names it under Based on', () => {
        const messages: Messages = [{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'Gelezen.', basedOn: ['Planning.docx'] }];
        for (let i = 1; i <= 10; i++) {
            messages.push({ id: `u${i}`, role: 'user', content: `vraag ${i}` });
            messages.push({ id: `a${i}`, role: 'assistant', content: `antwoord ${i}`, basedOn: ['Planning.docx'], chatSources: [{ name: 'Planning.docx', state: 'ready' }] });
        }
        renderView(messages);
        expect(screen.queryByTestId('chat-source-bar')).toBeNull();
        expect(screen.getByTestId('chat-sources-menu')).toHaveTextContent('Sources (1)');
        expect(screen.getAllByTestId('answer-based-on').at(-1)).toHaveTextContent('Based on: Planning.docx');
    });

    it('shows the file as reading while the turn that brought it runs', async () => {
        const user = userEvent.setup();
        renderView([{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [{ name: 'Planning.docx', type: 'application/msword' }] }, { id: 'a0', role: 'assistant', content: '', isStreaming: true }], { isLoading: true });
        await user.click(screen.getByRole('button', { name: 'Sources (1)' }));
        expect(await screen.findByRole('menuitem', { name: 'Planning.docx · Reading…' })).toBeInTheDocument();
        expect(screen.getByTestId('stop-generating-button')).toBeInTheDocument();
    });

    it('says where a file stopped being usable, once, with Add again', async () => {
        const user = userEvent.setup();
        renderView([
            { id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'ok' },
            { id: 'u1', role: 'user', content: 'en nu?' }, { id: 'a1', role: 'assistant', content: 'hm', ...GONE },
            { id: 'u2', role: 'user', content: 'nog eens' }, { id: 'a2', role: 'assistant', content: 'hm', ...GONE },
        ]);
        const notices = screen.getAllByTestId('source-lost-notice');
        expect(notices).toHaveLength(1);
        expect(notices[0]).toHaveTextContent('Planning.docx can no longer be used in this chat.');
        await user.click(screen.getByRole('button', { name: 'Sources (1)' }));
        expect(await screen.findByRole('menuitem', { name: 'Planning.docx · No longer available' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        const input = document.querySelector('input[type="file"]') as HTMLInputElement;
        const picked = vi.spyOn(input, 'click');
        await user.click(within(notices[0]).getByRole('button', { name: 'Add again' }));
        expect(picked).toHaveBeenCalled();
    });

    it('opens the Sources drawer at a file from the Sources list at the top right; a ready file has no status word', async () => {
        const user = userEvent.setup();
        renderView([{ id: 'u0', role: 'user', content: 'Lees dit', attachments: [FILE] }, { id: 'a0', role: 'assistant', content: 'ok' }]);
        await user.click(screen.getByRole('button', { name: 'Sources (1)' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Planning.docx' }));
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
