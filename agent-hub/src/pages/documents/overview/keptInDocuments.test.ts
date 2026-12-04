import { describe, expect, it } from 'vitest';
import { filesChat, OFFER } from '@/components/chat/sources/chatFiles.fixture';
import type { LibraryRow } from '../documentQueries';
import { chatItemsOf } from './chatItems';
import { keptInDocuments } from './useChatOverview';
import type { ChatFilesConversation } from './useChatFiles';

const conversation = (id: string): ChatFilesConversation => ({ id, kind: 'direct', title: 'Brief', updatedAt: '2026-12-03T12:00:00.000Z', messages: filesChat() } as ChatFilesConversation);
const saved = (conversationId: string, line: string, name = 'Anders genoemd.docx'): LibraryRow => ({
    id: 'k1', userId: 'me', name, docType: 'file',
    file: { format: 'docx', family: 'word', version: 2, size: 1, origin: { kind: 'conversation', conversationId, line } },
} as LibraryRow);

describe('a chat file saved to Documents', () => {
    it('is the library row from then on, by the chat line it came from, even under another name', () => {
        const items = chatItemsOf([conversation('c1')]);
        const offer = items.find((i) => i.name === OFFER);
        expect(offer).toBeDefined();
        expect(keptInDocuments(items, [saved('c1', OFFER.toUpperCase())]).has(offer?.id ?? '')).toBe(true);
    });

    it('is not folded by a library file of the same name from another chat', () => {
        const items = chatItemsOf([conversation('c1')]);
        expect(keptInDocuments(items, [saved('c2', OFFER, OFFER)]).size).toBe(0);
    });
});
