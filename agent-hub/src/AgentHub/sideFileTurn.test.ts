import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { besideFilePlaceholder, fileSelectionExtras, fileSelectionPayload, useFollowFileVersions, useSideFileInChat } from './sideFileTurn';
import { parkFileOpen, takeFileOpen } from '../components/chat/sideFile/fileOpenHandoff';
import useSideFileState, { type SideFileState } from './useSideFileState';
import { queryWrapper } from '@/test/queryWrapper';
import { focusChatBox, openFileBeside } from '../components/chat/sideFile/sideFileEvents';

/**
 * The file panel's side of a turn: what the turn sends (refs only), what the sent message keeps for its chips,
 * the panel state (a card's Open, steps between versions, selecting cleared on another version), and a new
 * version arriving in the chat.
 */
const card = (name: string, version: number) => ({ role: 'assistant', content: 'ok', files: [{ officeOf: { name, version, storageKey: `users/u1/${name}.${version}` } }] });

describe('file selection in a turn', () => {
    it('sends the file, the version and the refs; the message keeps the roles for its chips', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        expect(fileSelectionPayload(result.current)).toEqual({});
        act(() => result.current.open({ name: 'Deck.pptx' }));
        act(() => result.current.setSelection({ name: 'Deck.pptx', version: 3, items: [{ ref: 's3/2', slide: 3, role: 'title' }, { ref: 's4/bg', slide: 4, role: 'slide' }] }));
        expect(fileSelectionPayload(result.current)).toEqual({ fileSelection: { name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'] } });
        expect(fileSelectionExtras(result.current)).toEqual({ fileSelection: { name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'], roles: { 's3/2': 'title', 's4/bg': 'slide' }, selected: [{ ref: 's3/2', slide: 3, role: 'title' }, { ref: 's4/bg', slide: 4, role: 'slide' }] } });
        act(() => result.current.removeRefs(['s3/2', 's4/bg']));
        expect(result.current.selection).toBeNull();
    });

    it('an edit or a retry sends the selection its message was sent with, not what the panel holds now', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        act(() => result.current.open({ name: 'Deck.pptx' }));
        act(() => result.current.setSelection({ name: 'Deck.pptx', version: 4, items: [{ ref: 's1/2', slide: 1, role: 'title' }] }));
        const stored = { role: 'user', content: 'bigger', fileSelection: { name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'], roles: { 's3/2': 'title' }, stub: '[Selection: Deck.pptx v3, 2 items on slides 3–4]' } };
        expect(fileSelectionPayload(result.current, stored)).toEqual({ fileSelection: { name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'] } });
        expect(fileSelectionExtras(result.current, stored)).toEqual({ fileSelection: { name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'], roles: { 's3/2': 'title', 's4/bg': 'slide' }, selected: [{ ref: 's3/2', slide: 3, role: 'title' }, { ref: 's4/bg', slide: 4, role: 'slide' }] } });
        expect(fileSelectionPayload(result.current, { role: 'user', content: 'no selection' })).toEqual({});
        // A live message keeps a Word quote whole, so a resend sends the same text again.
        const quoted = { role: 'user', content: 'shorter', fileSelection: { name: 'Offer.docx', version: 2, items: [{ page: 2, quote: 'Payment within 30 days' }], pageCount: 3, roles: {}, selected: [{ ref: 'page:2/quote:1', slide: 2, role: 'quote', quote: 'Payment within 30 days' }] } };
        expect(fileSelectionPayload(result.current, quoted)).toEqual({ fileSelection: { name: 'Offer.docx', version: 2, items: [{ page: 2, quote: 'Payment within 30 days' }], pageCount: 3 } });
        expect(fileSelectionPayload(result.current)).toEqual({ fileSelection: { name: 'Deck.pptx', version: 4, items: ['s1/2'] } });
    });

    it('a card’s Open is claimed and opens the panel, closing the other occupants; another version clears the selection', () => {
        const closeOthers = vi.fn();
        const { result } = renderHook(() => useSideFileState(closeOthers));
        let claimed = false;
        act(() => { claimed = openFileBeside({ name: 'Deck.pptx', version: 2 }); });
        expect(claimed).toBe(true);
        expect(result.current.file).toEqual({ name: 'Deck.pptx', version: 2 });
        expect(closeOthers).toHaveBeenCalled();
        act(() => result.current.setSelection({ name: 'Deck.pptx', version: 2, items: [{ ref: 's1/2', slide: 1, role: 'title' }] }));
        act(() => result.current.showVersion(null));
        expect(result.current.selection).toBeNull();
        act(() => result.current.setSelection({ name: 'Deck.pptx', version: 3, items: [{ ref: 's1/2', slide: 1, role: 'title' }] }));
        act(() => result.current.dismiss());
        expect(result.current.file).toBeNull();
        expect(result.current.selection).not.toBeNull();
    });

    it('a new version in the chat steps the panel to it, or opens it when the side is free; opening a chat does neither', () => {
        const state = (file: SideFileState['file']): SideFileState => ({
            file, selection: null, open: vi.fn(), close: vi.fn(), dismiss: vi.fn(), showVersion: vi.fn(), setSelection: vi.fn(), removeRefs: vi.fn(), clearSelection: vi.fn(),
            claimFocus: () => false, opener: () => null, sent: vi.fn(),
        });
        const shown = state({ name: 'Deck.pptx', version: 2 });
        const { rerender } = renderHook(({ chat, messages }) => useFollowFileVersions(chat, messages, shown, false), { initialProps: { chat: 'c1', messages: [card('Deck.pptx', 2)] } });
        rerender({ chat: 'c1', messages: [card('Deck.pptx', 2), card('Deck.pptx', 3)] });
        expect(shown.showVersion).toHaveBeenCalledWith(null);

        const free = state(null);
        const second = renderHook(({ chat, messages }) => useFollowFileVersions(chat, messages, free, false), { initialProps: { chat: 'c1', messages: [] as unknown[] } });
        second.rerender({ chat: 'c2', messages: [card('Deck.pptx', 4)] });
        expect(free.open).not.toHaveBeenCalled();
        second.rerender({ chat: 'c2', messages: [card('Deck.pptx', 4), card('Deck.pptx', 5)] });
        expect(free.open).toHaveBeenCalledWith({ name: 'Deck.pptx', arrived: 5 });

        const busy = state(null);
        const third = renderHook(({ messages }) => useFollowFileVersions('c1', messages, busy, true), { initialProps: { messages: [] as unknown[] } });
        third.rerender({ messages: [card('Deck.pptx', 2)] });
        expect(busy.open).not.toHaveBeenCalled();
    });

    it('a new version under a new name (a new file named on its first change) moves the panel to it', () => {
        const shown: SideFileState = {
            file: { name: 'Naamloos rekenblad.xlsx', version: null }, selection: null, open: vi.fn(), close: vi.fn(), dismiss: vi.fn(), showVersion: vi.fn(),
            setSelection: vi.fn(), removeRefs: vi.fn(), clearSelection: vi.fn(), claimFocus: () => false, opener: () => null, sent: vi.fn(),
        };
        const renamed = { role: 'assistant', files: [{ officeOf: { name: 'Omzet per maand.xlsx', version: 2, storageKey: 'users/u1/omzet.2', line: 'Naamloos rekenblad.xlsx' } }] };
        const other = { role: 'assistant', files: [{ officeOf: { name: 'Notes.docx', version: 1, storageKey: 'users/u1/notes.1' } }] };
        const first = [card('Naamloos rekenblad.xlsx', 1)];
        const { rerender } = renderHook(({ messages }) => useFollowFileVersions('c1', messages, shown, false), { initialProps: { messages: first as unknown[] } });
        rerender({ messages: [...first, renamed] });
        expect(shown.open).toHaveBeenCalledWith({ name: 'Omzet per maand.xlsx', arrived: 2 });
        rerender({ messages: [...first, renamed, other] });
        expect(shown.open).toHaveBeenCalledTimes(1);
    });
});

describe('a file another page asked to show beside its chat', () => {
    it('opens once that chat is on screen, at the version asked for, and only for that chat', () => {
        parkFileOpen({ conversationId: 'c1', name: 'Offerte.docx', version: 2 });
        const { result, rerender } = renderHook(({ chatId }) => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: chatId ? { id: chatId } : null, messages: chatId === 'c1' ? [card('Offerte.docx', 2)] : [], sideFile, others: [] });
            return sideFile;
        }, { wrapper: queryWrapper(), initialProps: { chatId: 'other' as string | null } });
        expect(result.current.file).toBeNull();
        rerender({ chatId: 'c1' });
        expect(result.current.file).toMatchObject({ name: 'Offerte.docx', version: 2 });
        expect(takeFileOpen('c1')).toBeNull();
    });

    it('on a phone the chat shows with its place to type, the file as its card: the panel would cover the whole screen', () => {
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width: 767px'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
        try {
            parkFileOpen({ conversationId: 'c9', name: 'Offerte.pdf', version: null });
            const { result } = renderHook(() => {
                const sideFile = useSideFileState(() => undefined);
                useSideFileInChat({ directChatMode: true, chat: { id: 'c9' }, messages: [card('Offerte.pdf', 1)], sideFile, others: [] });
                return sideFile;
            }, { wrapper: queryWrapper() });
            expect(result.current.file).toBeNull();
            expect(takeFileOpen('c9')).toBeNull();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('waits until that chat shows its messages, through the chat id coming and going while it loads', () => {
        parkFileOpen({ conversationId: 'c2', name: 'Plan.docx', version: null });
        const { result, rerender } = renderHook(({ chatId, messages }) => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: chatId ? { id: chatId } : null, messages, sideFile, others: [] });
            return sideFile;
        }, { wrapper: queryWrapper(), initialProps: { chatId: 'other' as string | null, messages: [card('Notes.docx', 1)] as unknown[] } });
        rerender({ chatId: 'c2', messages: [] });
        rerender({ chatId: null, messages: [] });
        expect(result.current.file).toBeNull();
        rerender({ chatId: 'c2', messages: [card('Plan.docx', 2)] });
        expect(result.current.file).toMatchObject({ name: 'Plan.docx', version: null });
        expect(takeFileOpen('c2')).toBeNull();
    });

    it('opens a file of the chat that is already open behind the other page', () => {
        window.sessionStorage.clear();
        const { result, rerender } = renderHook(({ onScreen }) => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: 'cA' }, messages: [card('Offerte.docx', 1), card('Offerte.docx', 2)], sideFile, others: [], onScreen });
            return sideFile;
        }, { wrapper: queryWrapper(), initialProps: { onScreen: true } });
        act(() => result.current.close());
        rerender({ onScreen: false });
        act(() => parkFileOpen({ conversationId: 'cA', name: 'Offerte.docx', version: 1 }));
        rerender({ onScreen: true });
        expect(result.current.file).toMatchObject({ name: 'Offerte.docx', version: 1 });
        expect(takeFileOpen('cA')).toBeNull();
    });

    it('a new, empty file opens without taking the focus from the composer; left without a word, it goes', async () => {
        const fetched = vi.fn(async () => new Response(JSON.stringify({ removed: true }), { headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetched);
        try {
            parkFileOpen({ conversationId: 'c3', name: 'Naamloos document.docx', version: null, fresh: { documentId: 'd3' } });
            const { result, rerender } = renderHook(({ chatId, messages }) => {
                const sideFile = useSideFileState(() => undefined);
                useSideFileInChat({ directChatMode: true, chat: chatId ? { id: chatId } : null, messages, sideFile, others: [] });
                return sideFile;
            }, { wrapper: queryWrapper(), initialProps: { chatId: 'c3' as string | null, messages: [card('Naamloos document.docx', 1)] as unknown[] } });
            expect(result.current.file).toMatchObject({ name: 'Naamloos document.docx', fresh: { documentId: 'd3' } });
            expect(result.current.claimFocus()).toBe(false);
            rerender({ chatId: 'other', messages: [card('Notes.docx', 1)] });
            await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
            const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
            expect(String(url)).toContain('/api/studio-documents/files/new/abandon');
            expect(JSON.parse(String(init.body))).toEqual({ documentId: 'd3' });

            parkFileOpen({ conversationId: 'c4', name: 'Plan.docx', version: null, fresh: { documentId: 'd4' } });
            rerender({ chatId: 'c4', messages: [card('Plan.docx', 1)] });
            rerender({ chatId: 'c4', messages: [card('Plan.docx', 1), { role: 'user', content: 'Maak er een begroting van' }] });
            rerender({ chatId: 'other', messages: [] });
            await new Promise((done) => { setTimeout(done, 20); });
            expect(fetched).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('a new, empty file whose chat is left for another page (Documents) without a word goes too', async () => {
        const fetched = vi.fn(async () => new Response(JSON.stringify({ removed: true }), { headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetched);
        try {
            parkFileOpen({ conversationId: 'c6', name: 'Naamloos rekenblad.xlsx', version: null, fresh: { documentId: 'd6' } });
            const gone = vi.fn();
            const { rerender } = renderHook(({ onScreen }) => {
                const sideFile = useSideFileState(() => undefined);
                useSideFileInChat({ directChatMode: true, chat: { id: 'c6' }, messages: [card('Naamloos rekenblad.xlsx', 1)], sideFile, others: [], onScreen, onChatGone: gone });
            }, { wrapper: queryWrapper(), initialProps: { onScreen: true } });
            rerender({ onScreen: false });
            await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
            // The chat list no longer shows the chat that went with it.
            await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
            // The hub hears which chat went, so a chat that went while it was current is current no more.
            expect(gone).toHaveBeenCalledWith('c6');
            expect(JSON.parse(String((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ documentId: 'd6' });
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('after New → Excel the cursor lands in the new chat\'s box, also when the chat draws its box a moment later', async () => {
        parkFileOpen({ conversationId: 'c5', name: 'Naamloos rekenblad.xlsx', version: null, fresh: { documentId: 'd5' } });
        renderHook(() => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: 'c5' }, messages: [card('Naamloos rekenblad.xlsx', 1)], sideFile, others: [] });
        }, { wrapper: queryWrapper() });
        const form = document.createElement('form');
        form.dataset.testid = 'chat-input-form';
        const box = document.createElement('textarea');
        form.appendChild(box);
        await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
        document.body.appendChild(form);
        try {
            await vi.waitFor(() => expect(document.activeElement).toBe(box));
        } finally {
            form.remove();
        }
    });

    it('the box keeps the cursor while the new chat settles (a part of the page hidden a moment drops the focus), unless the person moves it', async () => {
        const form = document.createElement('form');
        form.dataset.testid = 'chat-input-form';
        const box = document.createElement('textarea');
        const other = document.createElement('button');
        form.appendChild(box);
        document.body.append(form, other);
        const frames = (n: number) => new Promise((done) => { const step = (left: number) => requestAnimationFrame(() => (left > 1 ? step(left - 1) : done(null))); step(n); });
        try {
            focusChatBox();
            await vi.waitFor(() => expect(document.activeElement).toBe(box));
            await frames(3);
            box.blur();
            expect(document.activeElement).toBe(document.body);
            await vi.waitFor(() => expect(document.activeElement).toBe(box));
            other.focus();
            await frames(5);
            expect(document.activeElement).toBe(other);
        } finally {
            form.remove();
            other.remove();
        }
    });

    it('the composer beside a new, empty file asks what it should become; something pointed at in a file asks about that', () => {
        const t = (_key: string, fallback: string) => fallback;
        const fresh = { file: { name: 'Naamloos document.docx', version: null, fresh: { documentId: 'd1' } } };
        expect(besideFilePlaceholder(t, fresh, false, 'Ask Bee anything...')).toBe('Say what this file should become...');
        expect(besideFilePlaceholder(t, fresh, true, 'Ask Bee anything...')).toBe('What do you want to know or change about this?');
        expect(besideFilePlaceholder(t, { file: { name: 'Plan.docx', version: null } }, false, 'Ask a follow-up...')).toBe('Ask a follow-up...');
        expect(besideFilePlaceholder(t, null, false, undefined)).toBeUndefined();
    });
});

describe('coming back to a chat', () => {
    const hub = (initialProps: { chatId: string | null }) => renderHook(({ chatId }) => {
        const sideFile = useSideFileState(() => undefined);
        const messages = chatId === 'a' ? [card('Offerte.docx', 2)] : chatId === 'b' ? [card('Notes.docx', 1)] : [];
        useSideFileInChat({ directChatMode: true, chat: chatId ? { id: chatId } : null, messages, sideFile, others: [] });
        return sideFile;
    }, { wrapper: queryWrapper(), initialProps });

    it('shows again the file it had open beside it, at the version it showed; another chat does not get it', () => {
        window.sessionStorage.clear();
        const { result, rerender } = hub({ chatId: 'a' });
        act(() => result.current.open({ name: 'Offerte.docx', version: 1 }));
        rerender({ chatId: 'b' });
        expect(result.current.file).toMatchObject({ name: 'Notes.docx' });
        rerender({ chatId: 'a' });
        expect(result.current.file).toMatchObject({ name: 'Offerte.docx', version: 1 });
    });

    it('a chat this tab never showed (a new tab, another day) opens with the newest file of its cards beside it', () => {
        window.sessionStorage.clear();
        const { result, rerender } = hub({ chatId: null });
        expect(result.current.file).toBeNull();
        rerender({ chatId: 'a' });
        expect(result.current.file).toMatchObject({ name: 'Offerte.docx', version: null });
        expect(result.current.claimFocus()).toBe(false);
    });

    it('a chat without a file card, or with another panel beside it, opens as it is', () => {
        window.sessionStorage.clear();
        const { result } = renderHook(() => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: 'n' }, messages: [{ role: 'user', content: 'hoi' }], sideFile, others: [] });
            return sideFile;
        }, { wrapper: queryWrapper() });
        expect(result.current.file).toBeNull();
        const other = renderHook(() => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: 'a' }, messages: [card('Offerte.docx', 2)], sideFile, others: [true] });
            return sideFile;
        }, { wrapper: queryWrapper() });
        expect(other.result.current.file).toBeNull();
    });

    it('a panel closed in that chat stays closed', () => {
        window.sessionStorage.clear();
        const { result, rerender } = hub({ chatId: 'a' });
        act(() => result.current.open({ name: 'Offerte.docx', version: null }));
        act(() => result.current.close());
        rerender({ chatId: 'b' });
        rerender({ chatId: 'a' });
        expect(result.current.file).toBeNull();
    });

    it('reopens a Bee Flow document it had beside it', () => {
        window.sessionStorage.clear();
        const opened: string[] = [];
        const { rerender } = renderHook(({ chatId, doc }) => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: chatId }, messages: [card('Notes.docx', 1)], sideFile, others: [], document: { id: doc, open: (id) => opened.push(id) } });
        }, { wrapper: queryWrapper(), initialProps: { chatId: 'a', doc: 'doc-1' as string | null } });
        rerender({ chatId: 'b', doc: null });
        rerender({ chatId: 'a', doc: null });
        expect(opened).toEqual(['doc-1']);
    });

    /** An answer that changed a Bee Flow document beside the chat: its tool steps name the document. */
    const docTurn = (documentId: string, name = 'document_edit') => ({ role: 'assistant', content: 'Gedaan.', toolHistory: [{ name, args: { documentId, slot: 'body' }, status: 'done' }] });
    const reopenedIn = (messages: unknown[]) => {
        const opened: string[] = [];
        renderHook(() => {
            const sideFile = useSideFileState(() => undefined);
            useSideFileInChat({ directChatMode: true, chat: { id: 'd' }, messages, sideFile, others: [], document: { id: null, open: (id) => opened.push(id) } });
            return sideFile;
        }, { wrapper: queryWrapper() });
        return opened;
    };

    it('a chat this tab never showed, that worked on a Bee Flow document, opens with that document beside it', () => {
        window.sessionStorage.clear();
        expect(reopenedIn([{ role: 'user', content: 'zet de datum op 4 december' }, docTurn('doc-7')])).toEqual(['doc-7']);
    });

    it('the newest of a file card and a document turn is what opens', () => {
        window.sessionStorage.clear();
        expect(reopenedIn([card('Offerte.docx', 2), docTurn('doc-7')])).toEqual(['doc-7']);
        window.sessionStorage.clear();
        expect(reopenedIn([docTurn('doc-7'), card('Offerte.docx', 2)])).toEqual([]);
    });

    it('a document the answer only made, or a step that failed, does not open beside the chat by itself', () => {
        window.sessionStorage.clear();
        expect(reopenedIn([docTurn('doc-8', 'create_document')])).toEqual([]);
        window.sessionStorage.clear();
        expect(reopenedIn([docTurn('doc-8', 'template_fill_start')])).toEqual([]);
        window.sessionStorage.clear();
        expect(reopenedIn([docTurn('doc-10', 'template_fill_set_values')])).toEqual(['doc-10']);
        window.sessionStorage.clear();
        expect(reopenedIn([{ role: 'assistant', content: '', toolHistory: [{ name: 'document_edit', args: { documentId: 'doc-9' }, status: 'error' }] }])).toEqual([]);
    });
});
