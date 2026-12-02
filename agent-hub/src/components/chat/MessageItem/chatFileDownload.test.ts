import { describe, expect, it } from 'vitest';
import { chatFileDownloadPath } from './chatFileDownload';

describe('chatFileDownloadPath', () => {
    const stored = '/api/storage/file/users/u1/documents/1_ab_Q3%20sales.xlsx';

    it('a card with a copy in Documents asks for the document as it is now, naming the stored file as the fallback', () => {
        const path = chatFileDownloadPath({ url: stored, documentId: 'doc-1', name: 'Q3-sales.xlsx', builtVersion: 'abc123' })!;
        const [route, query] = path.split('?');
        expect(route).toBe('/api/studio-documents/doc-1/chat-file');
        const params = new URLSearchParams(query);
        expect(params.get('file')).toBe('users/u1/documents/1_ab_Q3 sales.xlsx');
        expect(params.get('name')).toBe('Q3-sales.xlsx');
        expect(params.get('built')).toBe('abc123');
    });

    it('an older card (no fingerprint) still goes through the document, without a built version', () => {
        const params = new URLSearchParams(chatFileDownloadPath({ url: stored, documentId: 'doc-1', name: 'a.xlsx' })!.split('?')[1]);
        expect(params.has('built')).toBe(false);
    });

    it('a card without a copy in Documents keeps the address of the stored file', () => {
        expect(chatFileDownloadPath({ url: stored, name: 'a.xlsx' })).toBe(stored);
        expect(chatFileDownloadPath({ url: '/api/documents/download/x.pdf', documentId: 'doc-1' })).toBe('/api/documents/download/x.pdf');
    });

    it('the name the person should get travels with the link, for a stored file and for a document alike', () => {
        const saved = 'Q3-sales (version 2).xlsx';
        expect(new URLSearchParams(chatFileDownloadPath({ url: stored, documentId: 'doc-1', name: 'Q3-sales.xlsx' }, saved)!.split('?')[1]).get('name')).toBe(saved);
        const plain = chatFileDownloadPath({ url: stored, name: 'Q3-sales.xlsx' }, saved)!;
        expect(plain.startsWith(`${stored}?`)).toBe(true);
        expect(new URLSearchParams(plain.split('?')[1]).get('name')).toBe(saved);
        expect(chatFileDownloadPath({ url: '/api/documents/download/x.pdf' }, 'x.pdf')).toBe('/api/documents/download/x.pdf');
    });

    it('no file, no link', () => {
        expect(chatFileDownloadPath({ documentId: 'doc-1' })).toBeUndefined();
    });
});
