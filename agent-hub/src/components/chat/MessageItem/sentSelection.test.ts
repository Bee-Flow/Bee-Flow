// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sentSelectionChips } from './sentSelection';
import { selectionChips } from '../sideFile/selectionChips';
import type { SelectedItem } from '../sideFile/fileSelection';

const t = (_key: string, fallback: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), fallback);
const labels = (stored: Parameters<typeof sentSelectionChips>[0]) => sentSelectionChips(stored, t).map((c) => c.label);

/** What the server stores for a selection (usecases/ai/directChat/fileSelection.mts), and what the live message kept. */
describe('the chips of a sent message after a reload read as they did when it was sent', () => {
    it('a single cell is a cell, not an object on slide 0', () => {
        const live: SelectedItem[] = [{ ref: 'Q3!G1', slide: 0, role: 'cells' }];
        expect(labels({ name: 'Book.xlsx', items: ['Q3!G1'], roles: { 'Q3!G1': 'cell' } })).toEqual(selectionChips(live, t).map((c) => c.label));
        expect(labels({ name: 'Book.xlsx', items: ['Q3!G1'], roles: { 'Q3!G1': 'cell' } })).toEqual(['Q3 · G1']);
        expect(labels({ name: 'Book.xlsx', items: ['Data!B2:D9', 'Data!A:A'], roles: { 'Data!B2:D9': 'range', 'Data!A:A': 'columns' } })).toEqual(['Data · B2:D9', 'Data · A:A']);
    });
    it('text on a page of a PDF keeps its first words and its page', () => {
        const stored = { name: 'Offer.pdf', items: ['page:1/quote:1', 'page:2/area:2'], roles: { 'page:1/quote:1': 'quote', 'page:2/area:2': 'area' }, labels: { 'page:1/quote:1': 'Totaal incl. btw…' } };
        expect(labels(stored)).toEqual(['Page 1 · “Totaal incl. btw…”', 'Page 2 · area']);
    });
    it('text of a Word file that sits in no paragraph is its quote, a paragraph is a paragraph', () => {
        const stored = { name: 'Offer.docx', items: ['p:ab12', 'page:1/quote:2'], roles: { 'p:ab12': 'paragraph', 'page:1/quote:2': 'quote' }, labels: { 'page:1/quote:2': 'Text that is…' } };
        expect(labels(stored)).toEqual(['Paragraph', '“Text that is…”']);
    });
    it('a Word paragraph found from selected text keeps that text\'s first words after a reload', () => {
        const live: SelectedItem[] = [{ ref: 'page:1/quote:1', slide: 1, role: 'quote', quote: 'Specificatie' }];
        const stored = { name: 'Brief.docx', items: ['p:ab12'], roles: { 'p:ab12': 'paragraph' }, labels: { 'p:ab12': 'Specificatie' } };
        expect(labels(stored)).toEqual(selectionChips(live, t).map((c) => c.label));
        expect(labels(stored)).toEqual(['“Specificatie”']);
    });
    it('a whole sheet reads "Sheet Q3" after a reload too, whatever role the stored row kept', () => {
        const live: SelectedItem[] = [{ ref: "'Q3'", slide: 0, role: 'sheet' }];
        expect(labels({ name: 'Book.xlsx', items: ["'Q3'"], roles: { "'Q3'": 'sheet' } })).toEqual(selectionChips(live, t).map((c) => c.label));
        expect(labels({ name: 'Book.xlsx', items: ["'Q3'"], roles: {} })).toEqual(['Sheet Q3']);
        expect(labels({ name: 'Book.xlsx', items: ["'Q3'"], roles: {}, selected: live })).toEqual(['Sheet Q3']);
    });
    it('shapes and slides of a deck keep their slide and role', () => {
        const stored = { name: 'Deck.pptx', items: ['s4/7', 's5/bg'], roles: { 's4/7': 'title', 's5/bg': 'slide' } };
        expect(labels(stored)).toEqual(['Slide 4 · Title', 'Slide 5']);
    });
    it('a live message keeps its own items as they are', () => {
        const selected: SelectedItem[] = [{ ref: 'page:1/quote:1', slide: 1, role: 'quote', quote: 'Payment within 30 days', onPage: true }];
        expect(labels({ name: 'Offer.pdf', items: ['page:1/quote:1'], roles: {}, selected })).toEqual(['Page 1 · “Payment within 30…”']);
    });
    it('a stored row from before labels existed still reads sensibly', () => {
        expect(labels({ name: 'Offer.pdf', items: ['page:1/quote:1'], roles: { 'page:1/quote:1': 'quote' } })).toEqual(['Page 1 · text']);
    });
});
