import { describe, expect, it } from 'vitest';
import { answer, OFFER, filesChat } from '@/components/chat/sources/chatFiles.fixture';
import { storageFileUrl } from '@/components/chat/sideFile/fileVersions';
import { chatItemsOf } from './chatItems';
import type { ChatFilesConversation } from './useChatFiles';

const conversation = (messages: ChatFilesConversation['messages']): ChatFilesConversation => ({
    id: 'c1', kind: 'direct', title: 'Brief', updatedAt: '2026-12-03T12:00:00.000Z', messages,
} as ChatFilesConversation);

/** The card a library file has in the chat "Ask Bee" made for it, at a version of the library file. */
const libraryCard = (version: number, key = `users/u1/library/doc-1/v${version}-x.docx`) => ({
    kind: 'word', name: 'Brief.docx', url: `/api/studio-documents/doc-1/file/download?version=${version}`, source: 'library_file', documentId: 'doc-1',
    officeOf: { name: 'Brief.docx', version, storageKey: key, format: 'docx' },
});

describe('chatItemsOf', () => {
    it('lists a file of the chat with its versions', () => {
        const names = chatItemsOf([conversation(filesChat())]).filter((i) => i.source === 'chat').map((i) => i.name);
        expect(names).toContain(OFFER);
    });

    it('leaves out a library file the chat works on: Documents lists it as the library file itself', () => {
        const items = chatItemsOf([conversation([
            answer('a1', { files: [libraryCard(1)] }, '2026-12-03T10:00:00'),
            answer('a2', { files: [libraryCard(2)] }, '2026-12-03T10:05:00'),
        ])]);
        expect(items.filter((i) => i.source === 'chat')).toEqual([]);
    });

    it('keeps a reader\'s copy: a change made in the chat of a file they may only read is the chat\'s own file', () => {
        const copyKey = 'users/u2/office/v2-Brief.docx';
        const items = chatItemsOf([conversation([
            answer('a1', { files: [libraryCard(1)] }, '2026-12-03T10:00:00'),
            answer('a2', { files: [{ kind: 'word', name: 'Brief.docx', url: storageFileUrl(copyKey), source: 'office_edit', officeOf: { name: 'Brief.docx', version: 2, storageKey: copyKey } }] }, '2026-12-03T10:05:00'),
        ])]);
        expect(items.filter((i) => i.source === 'chat').map((i) => i.name)).toEqual(['Brief.docx']);
    });
});
