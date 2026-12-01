import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { peekUnsentQuestion } from '@/utils/unsentQuestion';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';

import DocumentBeePanel from './DocumentBeePanel';

const turns: Array<Record<string, unknown>> = [];
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/ai/chat/direct/stream')) {
        turns.push(JSON.parse(String(init?.body)));
        const sse = ['event: conversation_created\ndata: {"conversationId":"c1"}', 'event: content\ndata: {"text":"Shorter now."}', 'event: done\ndata: {"conversationId":"c1"}'].join('\n\n');
        return new Response(`${sse}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (url.includes('/ai/direct/conversations/c1')) {
        return Response.json({ messages: [{ id: 'm1', role: 'user', content: 'Earlier question' }, { id: 'm2', role: 'assistant', content: 'Earlier answer' }] });
    }
    if (url.includes('/ai/direct/conversations/')) return Response.json({ error: 'gone' }, { status: 404 });
    // The field's own lists (skills, integrations) are empty.
    return Response.json(url.includes('skills') ? [] : {});
}

const open = (over: { projectId?: string | null; flush?: () => Promise<unknown>; readOnly?: boolean } = {}) =>
    renderWithClient(<DocumentBeePanel documentId="d1" projectId={null} readOnly={false} flush={async () => undefined} onClose={vi.fn()} {...over} />);

beforeEach(() => { turns.length = 0; localStorage.clear(); sessionStorage.clear(); setCurrentUser('me'); vi.spyOn(globalThis, 'fetch').mockImplementation(answer); });
afterEach(() => { setCurrentUser(null); vi.restoreAllMocks(); });

describe('Ask Bee beside a page', () => {
    it('saves what was typed, then asks about this page in its project, without leaving it', async () => {
        const flush = vi.fn(async () => { expect(turns).toHaveLength(0); });
        const path = window.location.pathname;
        open({ projectId: 'p1', flush });
        await userEvent.click(screen.getByRole('button', { name: 'Make it shorter' }));
        expect(await screen.findByText('Shorter now.')).toBeInTheDocument();
        expect(flush).toHaveBeenCalled();
        expect(turns[0]).toMatchObject({ message: 'Make it shorter', sidePanelDocument: { id: 'd1' }, projectId: 'p1' });
        expect(window.location.pathname).toBe(path);
        await waitFor(() => expect(scopedStorage.getItem('documentChat:d1')).toBe('c1'));
    });

    it('continues the conversation of this page when it is opened again, and New chat starts the next one', async () => {
        scopedStorage.setItem('documentChat:d1', 'c1');
        open();
        expect(await screen.findByText('Earlier answer')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
        expect(screen.queryByText('Earlier answer')).not.toBeInTheDocument();
        expect(scopedStorage.getItem('documentChat:d1')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Make it shorter' }));
        await screen.findByText('Shorter now.');
        expect(turns[0].conversationId).toBeUndefined();
    });

    it('a question whose answer failed is in the field again after a reload, and in no other chat', async () => {
        vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (String(input instanceof Request ? input.url : input).endsWith('/ai/chat/direct/stream')
            ? Response.json({ error: 'The model is not available' }, { status: 400 }) : answer(input, init)));
        const view = open();
        await userEvent.click(screen.getByRole('button', { name: 'Make it shorter' }));
        expect(await screen.findByText('The model is not available')).toBeInTheDocument();
        expect(peekUnsentQuestion()).toBe('');
        view.unmount();
        const again = open();
        expect(await screen.findByDisplayValue('Make it shorter')).toBeInTheDocument();
        again.unmount();
        open();
        expect(screen.queryByDisplayValue('Make it shorter')).not.toBeInTheDocument();
    });

    it('an answered question is not offered again', async () => {
        const view = open();
        await userEvent.click(screen.getByRole('button', { name: 'Make it shorter' }));
        await screen.findByText('Shorter now.');
        view.unmount();
        open();
        expect(screen.queryByDisplayValue('Make it shorter')).not.toBeInTheDocument();
    });

    it('forgets a conversation that is gone, and offers a reader no changes', async () => {
        scopedStorage.setItem('documentChat:d1', 'old');
        open({ readOnly: true });
        await waitFor(() => expect(scopedStorage.getItem('documentChat:d1')).toBeNull());
        expect(screen.queryByRole('button', { name: 'Make it shorter' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Summarise this document' })).toBeInTheDocument();
    });

    it('takes a link to this page as open already, before the chat shell does', () => {
        const shell = vi.fn();
        window.addEventListener('beeflow:open-document-side', shell);
        open();
        const event = new CustomEvent('beeflow:open-document-side', { detail: { id: 'd1' }, cancelable: true });
        window.dispatchEvent(event);
        window.removeEventListener('beeflow:open-document-side', shell);
        expect(event.defaultPrevented).toBe(true);
        expect(shell).not.toHaveBeenCalled();
    });
});
