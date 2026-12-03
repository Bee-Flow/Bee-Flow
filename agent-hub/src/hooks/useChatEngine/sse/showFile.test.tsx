import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { dispatchSSEEvent } from './dispatch';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '../types';
import useSidePanelState from '@/AgentHub/useSidePanelState';
import { fileVersionsOf, latestCardVersion } from '@/components/chat/sideFile/fileVersions';
import { showFileTarget } from './showFile';

/**
 * "Show me the file" (the server's show_file tool): its `file` event opens the panel on the file and version it names,
 * also when that version is already the newest or the panel is closed, may take the place of another panel (the
 * person asked), moves no focus, and adds no card and no version to the answer.
 */
function conversation(messages: ChatMessage[]) {
    let list = messages;
    const ctx = { setMessages: (update: (prev: ChatMessage[]) => ChatMessage[]) => { list = update(list); } } as unknown as SseDispatchContext;
    const ids = { assistantMsgId: 'a2', activeIdRef: { current: 'a2' } } as unknown as SseDispatchIds;
    return { file: (data: Record<string, unknown>) => dispatchSSEEvent(ctx, 'file', data as SseEventData, ids), messages: () => list };
}

const card = (version: number) => ({
    name: 'Deck.pptx', url: `/api/storage/file/users/u1/deck-v${version}.pptx`,
    officeOf: { name: 'Deck.pptx', version, storageKey: `users/u1/deck-v${version}.pptx` },
});
const SHOW = { source: 'show_file', name: 'Deck.pptx', url: '/api/storage/file/users/u1/deck-v2.pptx', officeOf: { name: 'Deck.pptx', version: 2, storageKey: 'users/u1/deck-v2.pptx' } };

describe('show_file', () => {
    it('opens the closed panel on the named version, in place of another panel, without moving the focus', () => {
        const { result } = renderHook(() => useSidePanelState());
        act(() => result.current.openDocumentInSidePanel('doc-1'));
        const before = document.activeElement;
        const chat = conversation([{ id: 'a1', role: 'assistant', content: '', files: [card(1), card(2)] } as unknown as ChatMessage, { id: 'a2', role: 'assistant', content: '' } as ChatMessage]);
        act(() => { chat.file(SHOW); });
        expect(result.current.sideFile.file).toEqual({ name: 'Deck.pptx', version: 2 });
        expect(result.current.sidePanelDocumentId).toBeNull();
        expect(result.current.sideFile.claimFocus()).toBe(false);
        expect(document.activeElement).toBe(before);
    });

    it('adds no card to the answer and no version to the file', () => {
        const chat = conversation([{ id: 'a1', role: 'assistant', content: '', files: [card(1), card(2)] } as unknown as ChatMessage, { id: 'a2', role: 'assistant', content: '' } as ChatMessage]);
        chat.file(SHOW);
        expect(chat.messages()[1]?.files).toBeUndefined();
        // A stored row that kept the card (after a reload) still counts no version for it.
        const stored = [...chat.messages(), { id: 'a3', role: 'assistant', content: '', files: [{ ...SHOW, officeOf: { ...SHOW.officeOf, version: 1, storageKey: 'users/u1/deck-v1.pptx' } }] }];
        expect(fileVersionsOf(stored, 'Deck.pptx').map((v) => v.version)).toEqual([1, 2]);
        expect(latestCardVersion(stored)?.version).toBe(2);
    });

    it('reads the name and version from the card, or from its own fields', () => {
        expect(showFileTarget({ source: 'show_file', name: 'Offer.pdf', version: 3 })).toEqual({ name: 'Offer.pdf', version: 3 });
        expect(showFileTarget({ source: 'show_file', name: 'Offer.pdf' })).toEqual({ name: 'Offer.pdf', version: null });
        expect(showFileTarget({ name: 'Offer.pdf', version: 3 })).toBeNull();
    });
});

describe('a change taken back (undo_file_change) and a version sent again', () => {
    it('takes the undone version\'s card out, wherever it is: the version before is the newest again', () => {
        const chat = conversation([
            { id: 'a1', role: 'assistant', content: '', files: [card(2)] } as ChatMessage,
            { id: 'a2', role: 'assistant', content: '', files: [card(3)] } as ChatMessage,
        ]);
        chat.file({ ...card(2), replaces: card(3).url });
        expect(chat.messages().map((m) => (m.files ?? []).length)).toEqual([1, 0]);
        expect(fileVersionsOf(chat.messages(), 'Deck.pptx').map((v) => v.version)).toEqual([2]);
        expect(latestCardVersion(chat.messages())?.version).toBe(2);
    });
    it('a version sent again with more changes in it takes the place of its earlier card', () => {
        const chat = conversation([{ id: 'a2', role: 'assistant', content: '', files: [card(3)] } as ChatMessage]);
        const again = { ...card(3), officeOf: { ...card(3).officeOf, changed: ['s1/2', 's1/3'] } };
        chat.file(again);
        expect(chat.messages()[0].files).toEqual([again]);
    });
});
