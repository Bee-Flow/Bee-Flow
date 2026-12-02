import { describe, expect, it } from 'vitest';
import { fileVersionsOf, isPreviewableName, panelModeOf, latestCardVersion, storageKeyOfUrl } from './fileVersions';

/** The versions of a file in a chat: the upload is version 1, every stored copy's card adds one. */
const messages = [
    { role: 'user', content: 'here', attachments: [{ name: 'Deck.pptx', type: 'x', url: '/api/storage/file/users/u1/uploads/1_Deck.pptx' }] },
    { role: 'assistant', content: 'done', files: [{ url: '/api/storage/file/users/u1/documents/2_Deck.pptx', officeOf: { name: 'Deck.pptx', version: 2, storageKey: 'users/u1/documents/2_Deck.pptx', changed: ['s2/2', 4] } }] },
    { role: 'assistant', content: 'other', files: [{ officeOf: { name: 'Offer.docx', version: 2, storageKey: 'users/u1/documents/o.docx' } }] },
    { role: 'assistant', content: 'again', files: [{ url: '/api/storage/file/users/u1/documents/3_Deck.pptx', officeOf: { name: 'deck.pptx', version: 3 } }] },
];

describe('file versions', () => {
    it('lists the upload and each copy, oldest first, with what each change touched', () => {
        expect(fileVersionsOf(messages, 'Deck.pptx')).toEqual([
            { name: 'Deck.pptx', version: 1, key: 'users/u1/uploads/1_Deck.pptx', changed: [] },
            { name: 'Deck.pptx', version: 2, key: 'users/u1/documents/2_Deck.pptx', changed: ['s2/2'] },
            { name: 'deck.pptx', version: 3, key: 'users/u1/documents/3_Deck.pptx', changed: [] },
        ]);
    });

    it('the newest card is the last one in the chat', () => {
        expect(latestCardVersion(messages)?.version).toBe(3);
        expect(latestCardVersion(messages.slice(0, 3))?.name).toBe('Offer.docx');
        expect(latestCardVersion([])).toBeNull();
    });

    it('knows what it can show and where selection works', () => {
        expect(isPreviewableName('a.PDF')).toBe(true);
        expect(isPreviewableName('a.png')).toBe(false);
        expect(panelModeOf('a.pptx')).toBe('objects');
        expect(panelModeOf('a.DOCX')).toBe('words');
        expect(panelModeOf('a.pdf')).toBe('pdf');
        expect(panelModeOf('a.xlsm')).toBe('grid');
        expect(panelModeOf('a.png')).toBeNull();
        expect(storageKeyOfUrl('/api/storage/file/users/u1/a%20b.pdf?x=1')).toBe('users/u1/a b.pdf');
        expect(storageKeyOfUrl('https://elsewhere/x')).toBe('');
    });
});
