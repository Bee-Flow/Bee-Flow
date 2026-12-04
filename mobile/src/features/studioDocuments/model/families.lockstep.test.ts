/**
 * Pinned to the web's Documents overview: the family of every row and every
 * file name, and the list filter of every chip, run beside
 * pages/documents/overview/families.ts (differential); the file-name endings
 * match components/files/fileParts (textual: that file draws, so it cannot run here).
 */

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { FAMILIES, familyOfDocType, familyOfFileName, familyOfRow, listFilterOf, type Family } from './families';

const KINDS: Record<string, string> = { word: 'word', excel: 'spreadsheet', powerpoint: 'presentation', pdf: 'pdf', image: 'image' };
/** The web's fileKindOf, as this port reads it back: a family's kind, or 'file'. */
const webKindOf = (name: unknown) => {
    const family = familyOfFileName(typeof name === 'string' ? name : '');
    return family ? KINDS[family] : 'file';
};

const web = loadWebModule<{
    FAMILIES: Family[];
    familyOfDocType: (t: string) => Family;
    familyOfRow: (row: unknown) => Family;
    listFilterOf: (f: Family) => unknown;
    familyOfFileName: (n: string) => Family | null;
}>('pages/documents/overview/families.ts', { fileKindOf: webKindOf });

describe('families lockstep', () => {
    it('has the web’s chips, in its order, each asking the list the same', () => {
        expect([...FAMILIES]).toEqual(web.FAMILIES);
        for (const family of FAMILIES) expect(listFilterOf(family)).toEqual(web.listFilterOf(family));
    });

    it('puts every row in the web’s family', () => {
        const types = ['page', 'spreadsheet', 'presentation', 'notebook', 'invoice', 'quote', 'letter', 'document'];
        for (const docType of types) expect(familyOfDocType(docType)).toBe(web.familyOfDocType(docType));
        const files = ['word', 'excel', 'powerpoint', 'pdf', 'picture', 'odd', undefined].map((family) => ({ docType: 'file', file: family ? { family } : null }));
        for (const row of [...files, { docType: 'page' }]) expect(familyOfRow(row)).toBe(web.familyOfRow(row));
    });

    it('reads a file name the web’s way', () => {
        const names = ['a.docx', 'B.XLSX', 'deck.pptm', 'x.pdf', 'p.heic', 'p.JPEG', 'n.csv', 'notes.txt', 'zip.zip', 'a.svg'];
        for (const name of names) expect(familyOfFileName(name)).toBe(web.familyOfFileName(name));
        const parts = webSourceText('components/files/fileParts.tsx');
        for (const ending of ['.docx', '.docm', '.doc', '.odt', '.rtf', '.xlsx', '.xls', '.ods', '.csv', '.pptx', '.odp', '.pdf', '.heic', '.avif', '.tiff']) {
            expect(parts).toContain(`'${ending}'`);
        }
    });
});
