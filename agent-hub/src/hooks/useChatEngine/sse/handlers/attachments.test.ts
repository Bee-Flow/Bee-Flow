// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mergeReadStates } from './attachments';

describe('attachments_read', () => {
    it('puts each read state and file link on the matching chip, in order', () => {
        const merged = mergeReadStates(
            [{ name: 'a.pdf', type: 'application/pdf', content: 'B64' }, { name: 'a.pdf', type: 'application/pdf' }, { name: 'x.zip' }],
            [
                { name: 'a.pdf', read: { state: 'read', pages: 3 }, url: '/api/storage/file/users/u/uploads/a.pdf' },
                { name: 'a.pdf', read: { state: 'scan' } },
                { name: 'x.zip', read: { state: 'nonsense' }, url: 'javascript:alert(1)' },
            ],
        );
        expect(merged).toEqual([
            { name: 'a.pdf', type: 'application/pdf', content: 'B64', read: { state: 'read', pages: 3 }, url: '/api/storage/file/users/u/uploads/a.pdf' },
            { name: 'a.pdf', type: 'application/pdf', read: { state: 'scan' } },
            { name: 'x.zip' },
        ]);
    });
});
