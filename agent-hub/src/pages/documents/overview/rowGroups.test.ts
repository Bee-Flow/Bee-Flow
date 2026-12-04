import { describe, expect, it } from 'vitest';
import { familyOfDocType, familyOfFileName, familyOfRow, listFilterOf } from './families';
import { amongNewest, byTimeGroup, foldSameName, inPeriod, type Dated } from './rowGroups';

const NOW = new Date('2026-12-03T15:00:00');
const at = (iso: string) => new Date(iso).toISOString();
const row = (id: string, name: string, updatedAt: string, family: Dated['family'] = 'word'): Dated => ({ id, name, family, updatedAt: at(updatedAt) });

describe('families: what a row downloads as', () => {
    it('puts each Bee Flow kind under the family it downloads as, and every laid-out type under PDF', () => {
        expect(familyOfDocType('page')).toBe('word');
        expect(familyOfDocType('spreadsheet')).toBe('excel');
        expect(familyOfDocType('presentation')).toBe('powerpoint');
        expect(familyOfDocType('notebook')).toBe('notebook');
        for (const designed of ['quote', 'invoice', 'letter', 'report', 'security', 'document']) expect(familyOfDocType(designed)).toBe('pdf');
    });

    it('asks the library for a family on the server (pictures by its own word), and notebooks by their type', () => {
        expect(listFilterOf('word')).toEqual({ family: 'word' });
        expect(listFilterOf('image')).toEqual({ family: 'picture' });
        expect(listFilterOf('notebook')).toEqual({ docType: 'notebook' });
    });

    it('reads a library file\'s family from the file, a Bee Flow kind\'s from its type', () => {
        expect(familyOfRow({ docType: 'file', file: { family: 'excel' } })).toBe('excel');
        expect(familyOfRow({ docType: 'file', file: { family: 'picture' } })).toBe('image');
        expect(familyOfRow({ docType: 'page' })).toBe('word');
    });

    it('reads a real file\'s family from its name', () => {
        expect(familyOfFileName('Jaarrekening.DOCX')).toBe('word');
        expect(familyOfFileName('Begroting.xlsx')).toBe('excel');
        expect(familyOfFileName('Deck.pptx')).toBe('powerpoint');
        expect(familyOfFileName('scan.pdf')).toBe('pdf');
        expect(familyOfFileName('logo.png')).toBe('image');
        expect(familyOfFileName('notes.txt')).toBeNull();
    });
});

describe('folding rows with the same name', () => {
    it('folds rows of the same name and family under the newest, case and spaces aside, and leaves the rest alone', () => {
        const rows = [
            row('old', 'Offerte 2027', '2026-12-01T10:00'),
            row('new', 'offerte 2027 ', '2026-12-03T09:00'),
            row('pdf', 'Offerte 2027', '2026-12-02T10:00', 'pdf'),
            row('other', 'Notulen', '2026-12-02T08:00'),
        ];
        const folded = foldSameName(rows);
        expect(folded.map((f) => f.row.id)).toEqual(['new', 'pdf', 'other']);
        expect(folded[0]?.same.map((r) => r.id)).toEqual(['old']);
        expect(folded[1]?.same).toEqual([]);
    });
});

describe('time groups and the period', () => {
    it('groups by today, this week (from Monday) and earlier, in the order given', () => {
        const groups = byTimeGroup([row('a', 'A', '2026-12-03T10:00'), row('b', 'B', '2026-12-01T10:00'), row('c', 'C', '2026-11-28T10:00')], NOW);
        expect(groups.map((g) => [g.group, g.rows.map((r) => r.id)])).toEqual([['today', ['a']], ['week', ['b']], ['earlier', ['c']]]);
    });

    it('keeps a row in the period from its start on', () => {
        expect(inPeriod(row('a', 'A', '2026-12-03T00:30'), 'today', NOW)).toBe(true);
        expect(inPeriod(row('a', 'A', '2026-12-02T23:30'), 'today', NOW)).toBe(false);
        expect(inPeriod(row('a', 'A', '2026-11-30T09:00'), 'week', NOW)).toBe(true);
        expect(inPeriod(row('a', 'A', '2026-11-29T09:00'), 'week', NOW)).toBe(false);
        expect(inPeriod(row('a', 'A', '2026-12-01T00:00'), 'month', NOW)).toBe(true);
        expect(inPeriod(row('a', 'A', '2025-12-31T23:00'), 'year', NOW)).toBe(false);
        expect(inPeriod(row('a', 'A', '2001-01-01T00:00'), 'any', NOW)).toBe(true);
    });
});

describe('rows in an order of their own, others among them', () => {
    it('keeps the given order and puts each other row before the first one made earlier; without times, after them all', () => {
        const made: Record<string, number> = { a: Date.parse('2026-12-03T10:00'), b: Date.parse('2026-10-01T10:00'), c: Date.parse('2026-12-02T10:00') };
        const ordered = [row('a', 'A', '2026-11-01T00:00'), row('c', 'C', '2026-12-03T12:00'), row('b', 'B', '2026-12-03T13:00')];
        const chat = [row('x', 'X', '2026-11-15T10:00'), row('y', 'Y', '2026-12-03T11:00')];
        expect(amongNewest(ordered, chat, (r) => made[r.id] ?? null).map((r) => r.id)).toEqual(['y', 'a', 'c', 'x', 'b']);
        expect(amongNewest(ordered, chat, () => null).map((r) => r.id)).toEqual(['a', 'c', 'b', 'y', 'x']);
    });
});
