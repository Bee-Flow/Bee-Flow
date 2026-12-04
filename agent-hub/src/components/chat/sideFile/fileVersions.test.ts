import { describe, expect, it } from 'vitest';
import { fileVersionsOf, isPreviewableName, isRestorable, panelModeOf, latestCardVersion, storageKeyOfUrl } from './fileVersions';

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
            { name: 'Deck.pptx', version: 1, key: 'users/u1/uploads/1_Deck.pptx', changed: [], origin: 'upload' },
            { name: 'Deck.pptx', version: 2, key: 'users/u1/documents/2_Deck.pptx', changed: ['s2/2'] },
            { name: 'deck.pptx', version: 3, key: 'users/u1/documents/3_Deck.pptx', changed: [] },
        ]);
    });

    it('a file made before cards named their version is version 1 of its name, the newest such card counting', () => {
        const older = [
            { role: 'assistant', files: [{ name: 'Plan.pptx', kind: 'pptx', url: '/api/storage/file/users/u1/documents/a_Plan.pptx' }] },
            { role: 'assistant', files: [{ name: 'Plan.pptx', kind: 'pptx', url: '/api/storage/file/users/u1/documents/b_Plan.pptx' }, { name: 'Elsewhere.pdf', url: 'https://example.test/x.pdf' }] },
        ];
        expect(fileVersionsOf(older, 'plan.pptx')).toEqual([{ name: 'Plan.pptx', version: 1, key: 'users/u1/documents/b_Plan.pptx', changed: [] }]);
        expect(fileVersionsOf(older, 'Elsewhere.pdf')).toEqual([]);
        expect(fileVersionsOf([...messages, { role: 'assistant', files: [{ name: 'Deck.pptx', url: '/api/storage/file/users/u1/documents/old.pptx' }] }], 'Deck.pptx')).toHaveLength(3);
    });

    it('a copy saved under another name continues the line: the upload is its version 1, from either name', () => {
        const renamed = [
            { role: 'user', attachments: [{ name: 'Letter.docx', storageKey: 'users/u1/uploads/1_Letter.docx' }] },
            // Two edits in one turn keep only the newest card; its line still names the upload.
            { role: 'assistant', files: [{ source: 'office_edit', officeOf: { name: 'Letter-neat.docx', version: 3, storageKey: 'users/u1/documents/3_n.docx', line: 'Letter.docx', derivedFrom: { name: 'Letter-neat.docx', version: 2 } } }] },
            { role: 'assistant', files: [{ source: 'office_edit', officeOf: { name: 'Letter-neat.docx', version: 4, storageKey: 'users/u1/documents/4_n.docx', line: 'Letter.docx', derivedFrom: { name: 'Letter.docx', version: 1 } } }] },
        ];
        const line = [
            { name: 'Letter.docx', version: 1, key: 'users/u1/uploads/1_Letter.docx', changed: [], origin: 'upload' },
            { name: 'Letter-neat.docx', version: 3, key: 'users/u1/documents/3_n.docx', changed: [] },
            { name: 'Letter-neat.docx', version: 4, key: 'users/u1/documents/4_n.docx', changed: [] },
        ];
        expect(fileVersionsOf(renamed, 'Letter-neat.docx')).toEqual(line);
        expect(fileVersionsOf(renamed, 'letter.docx')).toEqual(line);
    });

    it('a rebuilt PDF shows the file it was made from one step back, as version 0, not restorable', () => {
        const rebuilt = [
            { role: 'user', attachments: [{ name: 'Offer.pdf', storageKey: 'users/u1/uploads/1_Offer.pdf' }] },
            { role: 'assistant', files: [{ kind: 'pdf', source: 'document_download', basedOn: { name: 'Offer.pdf' }, officeOf: { name: 'Offer-new.pdf', version: 1, storageKey: 'users/u1/documents/n1.pdf', format: 'pdf', derivedFrom: { name: 'Offer.pdf', version: 1 } } }] },
            { role: 'assistant', files: [{ kind: 'pdf', source: 'document_download', officeOf: { name: 'Offer-new.pdf', version: 2, storageKey: 'users/u1/documents/n2.pdf', format: 'pdf', derivedFrom: { name: 'Offer.pdf', version: 1 } } }] },
        ];
        const versions = fileVersionsOf(rebuilt, 'Offer-new.pdf');
        expect(versions).toEqual([
            { name: 'Offer.pdf', version: 0, key: 'users/u1/uploads/1_Offer.pdf', changed: [], origin: 'source' },
            { name: 'Offer-new.pdf', version: 1, key: 'users/u1/documents/n1.pdf', changed: [] },
            { name: 'Offer-new.pdf', version: 2, key: 'users/u1/documents/n2.pdf', changed: [] },
        ]);
        expect(versions.map(isRestorable)).toEqual([false, true, true]);
        // The source keeps its own versions: the upload only.
        expect(fileVersionsOf(rebuilt, 'Offer.pdf').map((v) => v.version)).toEqual([1]);
    });

    it('an edit of the person\'s own file is no rebuilt file: no version 0', () => {
        expect(fileVersionsOf(messages, 'Deck.pptx').some((v) => v.version === 0)).toBe(false);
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
