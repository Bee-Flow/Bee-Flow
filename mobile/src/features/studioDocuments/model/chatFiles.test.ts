import { chatFileItems, chatOf, keyOfStorageUrl } from './chatFiles';
import { readChatFilesPage } from '../api/chatFiles';

const PAGE = readChatFilesPage({
    conversations: [
        {
            id: 'c1',
            kind: 'direct',
            title: 'Q3 plan',
            updatedAt: '2026-11-03T10:00:00Z',
            messages: [
                { role: 'user', timestamp: '2026-11-01T10:00:00Z', attachments: [{ name: 'Plan.docx', type: 'application/x', url: '/api/storage/file/users/me/chat/1.docx' }] },
                {
                    role: 'assistant',
                    timestamp: '2026-11-02T10:00:00Z',
                    files: [
                        { name: 'Plan.docx', url: '/api/storage/file/users/me/chat/2.docx', officeOf: { name: 'Plan.docx', version: 2, storageKey: 'users/me/chat/2.docx', line: 'Plan.docx' } },
                        { name: 'notes.txt', url: '/api/storage/file/users/me/n.txt' },
                        { name: 'Twin.pdf', url: '/x', officeOf: { name: 'Twin.pdf', version: 1, library: { documentId: 'd9' } } },
                    ],
                    images: [{ url: '/api/storage/file/users/me/img.png', filename: 'chart.png' }],
                },
                { role: 'user', attachments: [{ name: 'photo.jpg', type: 'image/jpeg', url: '/api/storage/file/users/me/p.jpg', library: { documentId: 'd2' } }] },
            ],
        },
        { id: 'c2', kind: 'agent', agentId: 'a1', title: '', messages: 'junk' },
    ],
    more: true,
    before: '2026-10-01T00:00:00Z',
});

describe('chatFileItems', () => {
    it('makes one item per file line with its versions, and one per picture', () => {
        const items = chatFileItems(PAGE.conversations);
        expect(items.map((i) => [i.name, i.family, i.versions])).toEqual([
            ['Plan.docx', 'word', 2],
            ['chart.png', 'image', 1],
        ]);
        expect(items[0]).toMatchObject({ storageKey: 'users/me/chat/2.docx', at: '2026-11-02T10:00:00Z', conversation: { id: 'c1', title: 'Q3 plan' } });
        expect(PAGE).toMatchObject({ more: true, before: '2026-10-01T00:00:00Z' });
        expect(PAGE.conversations[1]?.messages).toEqual([]);
    });

    it('reads a stored address back to its key, and opens the chat a file came from', () => {
        expect(keyOfStorageUrl('/api/storage/file/users/me/a%20b.pdf?x=1')).toBe('users/me/a b.pdf');
        expect(keyOfStorageUrl('https://elsewhere/file')).toBe('');
        expect(chatOf({ id: 'c1', kind: 'direct', agentId: null, title: '', projectId: null })).toBe('/chat/c1');
        expect(chatOf({ id: 'c2', kind: 'agent', agentId: 'a1', title: '', projectId: null })).toBe('/agents/a1?c=c2');
    });
});
