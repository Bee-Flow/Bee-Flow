import { describe, expect, it } from 'vitest';
import { fieldCountOf, groupTemplates, outputOfDocType, shownOutputs, templateItems } from './templateOutputs';
import { initialWordValues, labelOfKey, withRow, wordValuesToSend } from './wordFieldValues';

/**
 * Templates sorted by what they make: which template lands in which group, how a search and an output chip narrow
 * them, which groups show, and the values a Word template's form sends.
 */

const row = (id: string, docType: string, extra: Record<string, unknown> = {}) => ({ id, name: `Template ${id}`, userId: 'me', docType, kind: 'template', ...extra });
const SOURCES = {
    rows: [row('quote', 'quote', { description: 'Our standard quote' }), row('deck', 'presentation'), row('sheet', 'spreadsheet'), row('block', 'letter', { kind: 'section' })],
    starters: [{ id: 'invoice', name: 'Invoice', docType: 'invoice', settings: { contract: { parameters: [{}, {}] } } }, { id: 'pitch', name: 'Pitch deck', docType: 'presentation' }],
    word: [{ id: 'w1', name: 'Engagement letter', fileName: 'engagement.docx', fields: [{ kind: 'text' as const, key: 'client', help: '' }] }],
};

describe('templates by output', () => {
    it('a deck makes a PowerPoint, every other designed template a PDF', () => {
        expect(outputOfDocType('presentation')).toBe('pptx');
        expect(outputOfDocType('quote')).toBe('pdf');
        expect(outputOfDocType(undefined)).toBe('pdf');
    });

    it('puts each template in its group: designed and built-in PDFs, Word templates, decks; no sheet or text block', () => {
        const groups = groupTemplates(templateItems(SOURCES));
        expect(groups.pdf.map((i) => i.id)).toEqual(['quote', 'builtin:invoice']);
        expect(groups.word.map((i) => i.id)).toEqual(['word:w1']);
        expect(groups.pptx.map((i) => i.id)).toEqual(['deck', 'builtin:pitch']);
    });

    it('the library\'s own templates come before the Word templates and the built-ins', () => {
        expect(templateItems(SOURCES).map((i) => i.source)).toEqual(['library', 'library', 'word', 'builtin', 'builtin']);
    });

    it('a search finds a template by its name (a Word one also by its file name), and an output chip keeps one group', () => {
        const items = templateItems(SOURCES);
        expect(groupTemplates(items, { query: 'quote' }).pdf.map((i) => i.id)).toEqual(['quote']);
        expect(groupTemplates(items, { query: 'standard' }).pdf).toEqual([]);
        expect(groupTemplates(items, { query: 'ENGAGEMENT.DOCX' }).word).toHaveLength(1);
        const word = groupTemplates(items, { output: 'word' });
        expect([word.pdf.length, word.word.length, word.pptx.length]).toEqual([0, 1, 0]);
    });

    it('shows a group with templates, or one the person may add to; a narrowed list hides the empty ones', () => {
        const groups = groupTemplates(templateItems({ ...SOURCES, word: [] }));
        const canAdd = { pdf: true, word: true, pptx: true };
        expect(shownOutputs(groups, { canAdd, narrowed: false })).toEqual(['pdf', 'word', 'pptx']);
        expect(shownOutputs(groups, { canAdd: { ...canAdd, word: false }, narrowed: false })).toEqual(['pdf', 'pptx']);
        expect(shownOutputs(groups, { canAdd, narrowed: true })).toEqual(['pdf', 'pptx']);
    });

    it('counts the fields a built-in or Word template asks for', () => {
        const items = templateItems(SOURCES);
        expect(fieldCountOf(items.find((i) => i.id === 'builtin:invoice')!)).toBe(2);
        expect(fieldCountOf(items.find((i) => i.id === 'word:w1')!)).toBe(1);
        expect(fieldCountOf(items.find((i) => i.id === 'quote')!)).toBeNull();
    });
});

describe('a Word template\'s form values', () => {
    const fields = [
        { kind: 'text' as const, key: 'client_name', help: '' },
        { kind: 'list' as const, key: 'lines', help: '', columns: [{ key: 'what', help: '' }, { key: 'amount', help: '' }] },
        { kind: 'yesno' as const, key: 'discount', help: '' },
    ];

    it('starts empty: a text, one empty row, nothing ticked', () => {
        expect(initialWordValues(fields)).toEqual({ client_name: '', lines: [{ what: '', amount: '' }], discount: false });
    });

    it('sends every field, and leaves the empty rows of a list out', () => {
        const values = { client_name: 'Bakker', lines: withRow([{ what: 'Advice', amount: '120' }], [{ key: 'what' }, { key: 'amount' }]), discount: true };
        expect(wordValuesToSend(fields, values)).toEqual({ client_name: 'Bakker', lines: [{ what: 'Advice', amount: '120' }], discount: true });
        expect(wordValuesToSend(fields, {})).toEqual({ client_name: '', lines: [], discount: false });
    });

    it('shows a tag as a label', () => {
        expect(labelOfKey('client_name')).toBe('Client name');
        expect(labelOfKey('bedrag')).toBe('Bedrag');
    });
});
