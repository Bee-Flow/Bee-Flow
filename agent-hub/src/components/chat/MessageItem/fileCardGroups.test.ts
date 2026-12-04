// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { downloadNameFor, groupFileCards, newestVersionOf } from './fileCardGroups';
import type { GeneratedFile } from './FileCard';

const card = (name: string, version: number, extra: Partial<GeneratedFile> = {}): GeneratedFile => ({
    name, url: `/api/storage/file/users/u1/documents/v${version}_${name}`, officeOf: { name, version, storageKey: `users/u1/documents/v${version}_${name}` }, ...extra,
});

describe('groupFileCards', () => {
    it('shows one card per file: the newest version made in the answer, and says how many changes went into it', () => {
        const groups = groupFileCards([card('Brief-netjes.docx', 2), card('Brief-netjes.docx', 3), card('Brief-netjes.docx', 4), card('Brief-netjes.docx', 5)]);
        expect(groups).toHaveLength(1);
        expect(groups[0].file.officeOf?.version).toBe(5);
        expect(groups[0].versions).toBe(4);
    });
    it('keeps different files apart, in the order they first appear', () => {
        const groups = groupFileCards([card('a.docx', 2), card('b.xlsx', 2), card('a.docx', 3)]);
        expect(groups.map((g) => [g.file.name, g.file.officeOf?.version, g.versions])).toEqual([['a.docx', 3, 2], ['b.xlsx', 2, 1]]);
    });
    it('draws no card for a show_file card: it only opened a version that is already there', () => {
        const shown = card('Brief.docx', 2, { source: 'show_file' });
        expect(groupFileCards([shown])).toEqual([]);
        const groups = groupFileCards([card('Brief.docx', 2), card('Brief.docx', 3, { source: 'show_file' })]);
        expect(groups.map((g) => [g.file.officeOf?.version, g.versions])).toEqual([[2, 1]]);
    });
    it('treats names that differ in case as one file', () => {
        expect(groupFileCards([card('Brief.docx', 2), card('brief.DOCX', 3)])).toHaveLength(1);
    });
    it('does not let an older version replace a newer card of the same file', () => {
        expect(groupFileCards([card('a.docx', 4), card('a.docx', 3)])[0].file.officeOf?.version).toBe(4);
    });
    it('merges the cards of one document in the library, and keeps two documents with the same name apart', () => {
        const doc = (id: string): GeneratedFile => ({ name: 'Offer.docx', documentId: id, url: `/api/storage/file/users/u1/documents/${id}.docx` });
        expect(groupFileCards([doc('d1'), doc('d1')])).toHaveLength(1);
        expect(groupFileCards([doc('d1'), doc('d2')])).toHaveLength(2);
    });
    it('draws no bare card (nothing to open, download or count) beside a real card of the same file', () => {
        const real = { ...card('Kwartaaloverzicht.xlsx', 4), documentId: 'lib-1' };
        const bare: GeneratedFile = { name: 'Kwartaaloverzicht.xlsx', kind: 'spreadsheet' };
        expect(groupFileCards([bare, real]).map((g) => g.file)).toEqual([real]);
        expect(groupFileCards([bare])).toHaveLength(1);
    });
    it('keeps a file without a version once, however often a tool reported it, and says no number of changes', () => {
        const plain: GeneratedFile = { name: 'Deck.pptx', kind: 'presentation' };
        const groups = groupFileCards([plain, plain, plain]);
        expect(groups).toHaveLength(1);
        expect(groups[0].versions).toBe(1);
    });
    it('one version sent again with more changes in it (several edits in one turn) is one change, not several', () => {
        const later = card('a.docx', 3, { officeOf: { name: 'a.docx', version: 3, changed: ['p:1', 'p:2'] }, drops: ['x'] } as Partial<GeneratedFile>);
        const groups = groupFileCards([card('a.docx', 3), later]);
        expect(groups.map((g) => [g.file, g.versions])).toEqual([[later, 1]]);
    });
});

describe('newestVersionOf and downloadNameFor', () => {
    it('finds the newest version of the card\'s file in the whole conversation', () => {
        const messages = [{ role: 'assistant', files: [card('a.docx', 2)] }, { role: 'assistant', files: [card('a.docx', 6)] }];
        expect(newestVersionOf(card('a.docx', 2), messages)).toBe(6);
        expect(newestVersionOf({ name: 'x.docx' }, messages)).toBeNull();
    });
    it('names a download plainly when it is the newest version and with its version when it is not', () => {
        const suffix = (v: number) => `versie ${v}`;
        expect(downloadNameFor('Brief-netjes.docx', 3, 3, suffix)).toBe('Brief-netjes.docx');
        expect(downloadNameFor('Brief-netjes.docx', 2, 3, suffix)).toBe('Brief-netjes (versie 2).docx');
        expect(downloadNameFor('Brief', 1, 2, suffix)).toBe('Brief (versie 1)');
        expect(downloadNameFor('Brief.docx', null, null, suffix)).toBe('Brief.docx');
    });
});
