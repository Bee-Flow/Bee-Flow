import { describe, expect, it } from 'vitest';
import { firstWords, selectionChips, selectionPayload, storedItems } from './selectionChips';
import type { SelectedItem } from './fileSelection';

/**
 * Chips and payload of every kind of selection: cells read "Sheet1 · B2:D9", a Word quote its first words, a PDF
 * quote or area its page; more than three collapse per unit; a turn sends refs, quotes and areas; a sent message
 * gives its items back, whole when it kept them, from refs and roles after a reload.
 */
const t = (_key: string, fallback: string, params: Record<string, unknown> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k]));
const cells = (ref: string): SelectedItem => ({ ref, slide: 0, role: 'cells' });
const quote = (page: number, text: string, onPage = false): SelectedItem => ({ ref: `page:${page}/quote:${text}`, slide: page, role: 'quote', quote: text, ...(onPage ? { onPage } : {}) });

describe('selection chips', () => {
    it('cut a quote to its first words', () => {
        expect(firstWords('Betaling binnen 30 dagen na factuurdatum')).toBe('Betaling binnen 30…');
        expect(firstWords('Totaal € 1.975,30')).toBe('Totaal € 1.975,30');
        expect(firstWords('Onvoorstelbaarlangewoordenzijnerookgewoon')).toBe('Onvoorstelbaarlangewoord…');
    });

    it('name cells, Word quotes, PDF quotes and areas, and paragraphs kept by a stored message', () => {
        expect(selectionChips([cells('Sheet1!B2:D9'), cells("'Q1 2026'!C:C")], t).map((c) => c.label)).toEqual(['Sheet1 · B2:D9', 'Q1 2026 · C:C']);
        // The roles the server's Excel selection stores: ranges, columns, rows, a whole sheet.
        expect(selectionChips([{ ref: 'Data!B:D', slide: 0, role: 'columns' }, { ref: 'Data', slide: 0, role: 'sheet' }], t).map((c) => c.label)).toEqual(['Data · B:D', 'Sheet Data']);
        // A whole sheet from its corner or Ctrl+A: one item, its name unquoted (a name that reads as a cell is quoted in the ref).
        expect(selectionChips([{ ref: "'Q3'", slide: 0, role: 'sheet' }, { ref: "'It''s'", slide: 0, role: 'sheet' }], t).map((c) => c.label)).toEqual(['Sheet Q3', "Sheet It's"]);
        expect(selectionChips([quote(1, 'Betaling binnen 30 dagen')], t)[0]?.label).toBe('“Betaling binnen 30…”');
        expect(selectionChips([quote(2, 'Totaal € 1.975,30', true)], t)[0]?.label).toBe('Page 2 · “Totaal € 1.975,30”');
        const area: SelectedItem = { ref: 'page:1/area:0.1,0.1,0.2,0.2', slide: 1, role: 'area', area: [0.1, 0.1, 0.2, 0.2] };
        expect(selectionChips([area], t)[0]?.label).toBe('Page 1 · area');
        expect(selectionChips([{ ref: 'p:1A2B', slide: 0, role: 'paragraph' }, { ref: 'page:3/quote:2', slide: 3, role: 'quote' }], t).map((c) => c.label))
            .toEqual(['Paragraph', 'Page 3 · text']);
    });

    it('collapse past three: pages for text, a plain count for cells', () => {
        const four = [quote(1, 'a b'), quote(2, 'c d'), quote(2, 'e f'), quote(3, 'g h')];
        expect(selectionChips(four, t)).toEqual([{ refs: four.map((i) => i.ref), label: '4 items on pages 1–3' }]);
        expect(selectionChips([cells('S!A1'), cells('S!B1'), cells('S!C1'), cells('S!D1')], t)[0]?.label).toBe('4 items');
    });
});

describe('selection payload', () => {
    it('sends refs, quotes with their page, areas, and the page count', () => {
        const area: SelectedItem = { ref: 'page:1/area:x', slide: 1, role: 'area', area: [0.1, 0.2, 0.3, 0.4], box: [0.1, 0.2, 0.3, 0.4] };
        expect(selectionPayload({ name: 'Offer.pdf', version: 1, pageCount: 4, items: [quote(2, 'Totaal', true), area] }))
            .toEqual({ name: 'Offer.pdf', version: 1, pageCount: 4, items: [{ page: 2, quote: 'Totaal' }, { page: 1, area: [0.1, 0.2, 0.3, 0.4] }] });
        expect(selectionPayload({ name: 'Book.xlsx', version: 2, items: [cells('Sheet1!B2:D9')] })).toEqual({ name: 'Book.xlsx', version: 2, items: ['Sheet1!B2:D9'] });
    });

    it('leaves out a quote whose text a reload did not keep; nothing left is no payload', () => {
        expect(selectionPayload({ name: 'Offer.pdf', version: 1, items: [{ ref: 'page:2/quote:1', slide: 2, role: 'quote' }] })).toBeNull();
    });
});

describe('stored items', () => {
    it('a live message keeps its items whole', () => {
        const kept = { items: [{ page: 2, quote: 'Totaal' }], selected: [{ ref: 'page:2/quote:Totaal', slide: 2, role: 'quote', quote: 'Totaal', onPage: true }] };
        expect(storedItems(kept)).toEqual([{ ref: 'page:2/quote:Totaal', slide: 2, role: 'quote', quote: 'Totaal', onPage: true }]);
    });

    it('a stored row gives cells, paragraphs and page items back from refs and roles', () => {
        expect(storedItems({ items: ['Data!B2:C3', 'p:1A', 'page:4/area:2'], roles: { 'p:1A': 'paragraph', 'page:4/area:2': 'area' } })).toEqual([
            { ref: 'Data!B2:C3', slide: 0, role: 'cells' }, { ref: 'p:1A', slide: 0, role: 'paragraph' }, { ref: 'page:4/area:2', slide: 4, role: 'area' },
        ]);
    });
});

describe('one bullet of a slide text box', () => {
    // Replay: one bullet clicked on slide 2 read "Slide 2 · Text" (the whole box), and the edit hit the first bullet.
    const bullet: SelectedItem = { ref: 's2/3', slide: 2, role: 'body', quote: 'De imitatiespel-test wordt een maatstaf' };

    it('its chip names the words of that bullet, and the turn sends the shape with them', () => {
        expect(selectionChips([bullet], t)[0]?.label).toBe('Slide 2 · “De imitatiespel-test…”');
        expect(selectionPayload({ name: 'AI.pptx', version: 3, items: [bullet] })).toEqual({ name: 'AI.pptx', version: 3, items: [{ ref: 's2/3', quote: 'De imitatiespel-test wordt een maatstaf' }] });
    });

    it('a box clicked without a line stays the box; a Word paragraph kept by a stored message is still sent by its ref', () => {
        expect(selectionChips([{ ref: 's2/3', slide: 2, role: 'body' }], t)[0]?.label).toBe('Slide 2 · Text');
        expect(selectionPayload({ name: 'B.docx', version: 1, items: [{ ref: 'p:1A', slide: 0, role: 'paragraph', quote: 'Wij vragen u' }] })?.items).toEqual(['p:1A']);
    });
});
