import { act } from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch } from '@/test/directChatViewKit';
import * as host from '@/utils/ncDraft';

const page = { app: 'files', label: 'Files', title: 'Quarterly report.xlsx', sections: [{ label: 'Sheet', items: ['H24'] }] };
const context = (value: object | null) => ({ type: 'onespace:context', context: value, id: 'selection-1', version: 1 });

function open({ compact = true, isMobile = true, input = '', started = false, incognito = false } = {}) {
    const surface = { kind: 'onespace' as const, top: window, frame: document.createElement('iframe'), compact };
    vi.spyOn(host, 'ncDraftSurface').mockReturnValue(surface);
    vi.spyOn(host, 'resolveNcDraftSurface').mockReturnValue(surface);
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const emit = (value: object | null) => act(() => {
        window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin, data: context(value) }));
    });
    const props = directChatViewProps(started ? [{ id: 'u1', role: 'user', content: 'Tell me more' }] : [], started ? { id: 'c1' } : null);
    renderDirectChatView({
        ...props, isMobile, incognito, chatInput: input, user: { ...props.user, id: 'u1', displayName: 'Riley Example', oneSpacePageVersion: 2 },
    });
    return { emit, post, props };
}

describe('OneSpace compact side panel', () => {
    stubEmptyFetch();
    afterEach(() => vi.restoreAllMocks());

    it.each([
        { compact: true, isMobile: true },
        { compact: true, isMobile: false },
        { compact: false, isMobile: true },
        { compact: false, isMobile: false },
    ])('centres the personal greeting and composer together (compact=$compact, mobile=$isMobile)', ({ compact, isMobile }) => {
        open({ compact, isMobile });
        const empty = screen.getByTestId('empty-chat-state');
        const home = within(empty).getByTestId(compact ? 'onespace-home' : 'chat-home');
        expect(within(home).getByTestId('composer-column')).toBeVisible();
        const greeting = within(home).getByRole('heading', { level: 1 });
        expect(greeting).toHaveTextContent(/^Good (morning|afternoon|evening), Riley\. How can I help\?$/);
    });

    it('keeps the empty composer out of the follow-to-latest scroller', () => {
        const { props } = open();
        expect(props.messagesContainerRef.current).toBeNull();
    });

    it('follows messages once the OneSpace conversation has started', () => {
        const { props } = open({ started: true });
        expect(screen.queryByTestId('onespace-home')).toBeNull();
        expect(props.messagesEndRef.current).toBeInTheDocument();
        expect(props.messagesContainerRef.current).toContainElement(props.messagesEndRef.current);
    });

    it('only offers the new UI to the marked host and keeps old removal controls intact', () => {
        const { emit, post } = open({ compact: false });
        expect(post.mock.calls.some(([m]) => m.capabilities?.includes('compact-ui-v1'))).toBe(false);
        emit(page);
        expect(screen.getByTestId('chat-home')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Remove OneSpace' })).toBeVisible();
        expect(screen.queryByTestId('onespace-privacy')).toBeNull();
    });

    it('offers questions for the active page and seeds only the editable draft', async () => {
        const { emit, post, props } = open();
        expect(post.mock.calls.some(([m]) => m.capabilities?.includes('compact-ui-v1'))).toBe(true);
        expect(screen.getByTestId('onespace-home')).toBeVisible();
        expect(screen.queryByTestId('onespace-questions')).toBeNull();
        expect(screen.queryByTestId('chat-home')).toBeNull();
        emit(page);
        const prompts = screen.getByTestId('onespace-questions');
        expect(within(prompts).getByRole('button', { name: /selected cells/ })).toBeVisible();
        expect(prompts).not.toHaveTextContent(page.title);
        emit({ ...page, app: 'calendar', label: 'Calendar', title: 'Meetings' });
        expect(screen.queryByRole('button', { name: /selected cells/ })).toBeNull();
        await userEvent.setup().click(screen.getByRole('button', { name: /appointments overlap/ }));
        expect(props.setChatInput).toHaveBeenCalledWith('Which appointments overlap?');
        expect(props.sendMessage).not.toHaveBeenCalled();
    });

    it('matches only complete file extensions, ignoring case', () => {
        const { emit } = open();
        for (const [title, question] of [
            ['Plan.XlSX', 'selected cells'], ['Deck.pPtX', 'this slide'],
            ['Notes.DOCx', 'text clearer'], ['Notes.oDT', 'text clearer'],
            ['Notes.Md', 'text clearer'], ['Notes.txt', 'text clearer'],
            ['Plan.xlsx.bak', 'Which files'], ['Deckpptx', 'Which files'], ['Notes.txt ', 'Which files'],
        ]) {
            emit({ ...page, title });
            expect(screen.getByTestId('onespace-questions')).toHaveTextContent(question);
        }
    });

    it('keeps the web preference unchanged, reports effective privacy and can stop from within the chat', async () => {
        const { emit, post } = open();
        const web = () => screen.queryByTestId('composer-pill-web-search');
        expect(web()).toBeVisible();
        emit(page);
        expect(web()).toBeNull();
        expect(screen.getByTestId('onespace-privacy')).toHaveTextContent('Web and memory off');
        expect(screen.getByTestId('onespace-privacy')).toHaveTextContent('Read only');
        expect(screen.queryByText('OneSpace · Files · Quarterly report.xlsx')).toBeNull();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Stop sharing this page' }));
        expect(post).toHaveBeenCalledWith({ type: 'bee-flow:context-remove', version: 1 }, location.origin);
        expect(screen.queryByTestId('onespace-privacy')).toBeNull();
        expect(screen.queryByTestId('onespace-questions')).toBeNull();
        expect(web()).toBeVisible();
        expect(document.activeElement?.tagName).toBe('TEXTAREA');
    });

    it('announces the app once on its overview and keeps distinct document names', () => {
        const { emit } = open();
        emit({ ...page, title: page.label });
        const status = () => within(screen.getByTestId('onespace-privacy')).getByRole('status');
        expect(status()).toHaveAttribute('title', 'Files · Read only');
        expect(status()).not.toHaveTextContent('Files · Files');
        emit(page);
        expect(status()).toHaveAttribute('title', 'Files · Quarterly report.xlsx · Read only');
    });

    it.each([{ input: 'Existing draft' }, { started: true }, { incognito: true }])('does not replace a draft or offer suggestions outside an empty page chat %#', options => {
        const { emit, props } = open(options);
        emit(page);
        expect(screen.queryByTestId('onespace-questions')).toBeNull();
        expect(props.setChatInput).not.toHaveBeenCalled();
        expect(props.sendMessage).not.toHaveBeenCalled();
    });
});
