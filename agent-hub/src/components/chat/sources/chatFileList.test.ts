// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chatFileList, fileCount, rowNamed } from './chatFileList';
import { answer, DECK, filesChat, OFFER, OFFER_PDF, upload, user, versionCard } from './chatFiles.fixture';

describe('chatFileList', () => {
    it('one row per file, with its versions newest first and the upload as the original', () => {
        const { rows } = chatFileList(filesChat());
        expect(rows.map((r) => r.name)).toEqual([OFFER, OFFER_PDF, DECK]);
        const offer = rows[0];
        expect(offer.versions.map((v) => [v.version, v.origin])).toEqual([[3, 'edit'], [2, 'edit'], [1, 'upload']]);
        expect(offer.versions[0].at).toBe('2026-12-03T10:42:00');
        expect(offer.kind).toBe('word');
        expect(offer.previewable).toBe(true);
    });

    it('puts the person\'s files and the made files in their own groups', () => {
        const { rows } = chatFileList(filesChat());
        expect(rows.map((r) => [r.name, r.group])).toEqual([[OFFER, 'yours'], [OFFER_PDF, 'made'], [DECK, 'made']]);
    });

    it('a rebuilt PDF is its own row that names its source, and the source names it back', () => {
        const { rows } = chatFileList(filesChat());
        const pdf = rows.find((r) => r.name === OFFER_PDF);
        expect(pdf?.madeFrom).toBe(OFFER);
        expect(pdf?.versions.map((v) => v.version)).toEqual([1]);
        expect(rows.find((r) => r.name === OFFER)?.derived).toEqual([OFFER_PDF]);
    });

    it('lists the attached and the made pictures, and counts files and pictures but not versions', () => {
        const list = chatFileList(filesChat());
        expect(list.images.map((i) => i.name)).toEqual(['bee-1.png', 'logo.png']);
        expect(fileCount(list)).toBe(5);
    });

    it('a copy saved under another name stays one row, named as the file is now', () => {
        const messages = [
            user('u1', [upload('Brief.docx')]),
            answer('a1', { files: [versionCard('Brief-netjes.docx', 2, {}, { line: 'Brief.docx', derivedFrom: { name: 'Brief.docx', version: 1 } })] }),
        ];
        const { rows } = chatFileList(messages);
        expect(rows).toHaveLength(1);
        expect(rows[0].name).toBe('Brief-netjes.docx');
        expect(rows[0].versions.map((v) => v.name)).toEqual(['Brief-netjes.docx', 'Brief.docx']);
        expect(rowNamed(rows, 'Brief.docx')).toBe(rows[0]);
    });

    it('a card of the copy that does not name the line itself still joins it', () => {
        const messages = [
            user('u1', [upload('Deck.pptx')]),
            answer('a1', { files: [versionCard('Deck-mooi.pptx', 2, {}, { derivedFrom: { name: 'Deck.pptx', version: 1 } })] }),
            answer('a2', { files: [versionCard('Deck-mooi.pptx', 3, {}, { line: 'Deck.pptx', derivedFrom: { name: 'Deck-mooi.pptx', version: 2 } })] }),
        ];
        const { rows } = chatFileList(messages);
        expect(rows.map((r) => [r.name, r.group])).toEqual([['Deck-mooi.pptx', 'yours']]);
    });

    it('a restored version says which version it brought back', () => {
        const messages = [...filesChat(), answer('r1', { files: [versionCard(OFFER, 4, {}, { derivedFrom: { name: OFFER, version: 1 } })], fileRestore: { name: OFFER, from: 1, version: 4 } })];
        const offer = chatFileList(messages).rows[0];
        expect(offer.versions[0]).toMatchObject({ version: 4, origin: 'restore', restoredFrom: 1 });
    });

    it('a card that only showed a version adds nothing', () => {
        const messages = [...filesChat(), answer('s1', { files: [{ ...versionCard(OFFER, 2), source: 'show_file' }] })];
        expect(chatFileList(messages).rows[0].versions).toHaveLength(3);
    });

    it('a file made before cards named their version still opens in the viewer: one version, previewable', () => {
        const messages = [answer('a1', { files: [{ name: 'Oud.pptx', kind: 'pptx', url: '/api/storage/file/users/me/documents/o.pptx' }] })];
        expect(rowNamed(chatFileList(messages).rows, 'Oud.pptx')).toMatchObject({ previewable: true, versions: [expect.objectContaining({ version: 1 })] });
    });

    it('keeps the read state of an upload and a file without versions', () => {
        const messages = [user('u1', [{ name: 'notes.txt', type: 'text/plain', read: { state: 'unreadable' } }])];
        const [row] = chatFileList(messages).rows;
        expect(row).toMatchObject({ name: 'notes.txt', status: 'failed', versions: [], previewable: false, kind: 'file' });
    });
});
