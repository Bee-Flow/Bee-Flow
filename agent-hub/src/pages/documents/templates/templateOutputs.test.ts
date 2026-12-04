import { describe, expect, it } from 'vitest';
import { builtinOutline, fieldCountOf, fieldLabels, narrowTemplates, outputCounts, outputOfDocType, readablePath, showGaps, sortTemplates, starterPaperHtml, templateItems, templateSections } from './templateOutputs';
import { initialWordValues, labelOfKey, withRow, wordValuesToSend } from './wordFieldValues';

/**
 * The templates of the tab: what each makes, how the search and an output chip narrow them, the counts on the chips,
 * the order (the built-ins last, under their own heading), what a built-in one asks for, and the values a Word
 * template's form sends.
 */

const row = (id: string, docType: string, extra: Record<string, unknown> = {}) => ({ id, name: `Template ${id}`, userId: 'me', docType, kind: 'template', ...extra });
const SOURCES = {
    rows: [
        row('quote', 'quote', { description: 'Our standard quote', updatedAt: '2026-11-01T10:00:00Z' }), row('deck', 'presentation', { updatedAt: '2026-12-01T10:00:00Z' }),
        row('sheet', 'spreadsheet'), row('block', 'letter', { kind: 'section' }),
    ],
    starters: [
        { id: 'invoice', name: 'Invoice', docType: 'invoice', settings: { contract: { parameters: [{ key: 'customer.name', label: 'Customer name' }, { key: 'total', label: 'Total' }] } } },
        { id: 'pitch', name: 'Pitch deck', docType: 'presentation', bodyHtml: '# {{title}}\n\n{{subtitle}}\n\n## The challenge\n- …\n\n## Thank you\n<!-- layout: closing -->\n' },
    ],
    word: [{ id: 'w1', name: 'Engagement letter', fileName: 'engagement.docx', updatedAt: '2026-11-15T10:00:00Z', fields: [{ kind: 'text' as const, key: 'client', help: '' }] }],
};

const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);

describe('the templates of the tab', () => {
    it('a deck makes a PowerPoint, every other designed template a PDF', () => {
        expect(outputOfDocType('presentation')).toBe('pptx');
        expect(outputOfDocType('quote')).toBe('pdf');
        expect(outputOfDocType(undefined)).toBe('pdf');
    });

    it('takes designed and built-in templates, Word templates and decks; no sheet or text block', () => {
        const items = templateItems(SOURCES);
        expect(ids(items)).toEqual(['quote', 'deck', 'word:w1', 'builtin:invoice', 'builtin:pitch']);
        expect(items.map((i) => i.output)).toEqual(['pdf', 'pptx', 'word', 'pdf', 'pptx']);
    });

    it('a search finds a template by its name (a Word one also by its file name), and an output chip keeps that output', () => {
        const items = templateItems(SOURCES);
        expect(ids(narrowTemplates(items, { query: 'quote' }))).toEqual(['quote']);
        expect(narrowTemplates(items, { query: 'standard' })).toEqual([]);
        expect(ids(narrowTemplates(items, { query: 'ENGAGEMENT.DOCX' }))).toEqual(['word:w1']);
        expect(ids(narrowTemplates(items, { output: 'pptx' }))).toEqual(['deck', 'builtin:pitch']);
    });

    it('counts every output for its chip, and all of them', () => {
        expect(outputCounts(templateItems(SOURCES))).toEqual({ all: 5, pdf: 2, word: 1, pptx: 2 });
        expect(outputCounts([])).toEqual({ all: 0, pdf: 0, word: 0, pptx: 0 });
    });

    it('orders the templates by when they changed or by name, the built-ins always last', () => {
        const items = templateItems(SOURCES);
        expect(ids(sortTemplates(items, 'updated'))).toEqual(['deck', 'word:w1', 'quote', 'builtin:invoice', 'builtin:pitch']);
        expect(ids(sortTemplates(items, 'name'))).toEqual(['word:w1', 'deck', 'quote', 'builtin:invoice', 'builtin:pitch']);
    });

    it('puts the built-ins in a section of their own; an empty section is left out', () => {
        const sections = templateSections(templateItems(SOURCES));
        expect(sections.map((s) => [s.id, ids(s.items)])).toEqual([['own', ['quote', 'deck', 'word:w1']], ['builtin', ['builtin:invoice', 'builtin:pitch']]]);
        expect(templateSections(templateItems({ ...SOURCES, rows: [], word: [] })).map((s) => s.id)).toEqual(['builtin']);
    });

    it('says what a built-in template asks for and, for a deck, its slides, without the template\'s own tokens', () => {
        expect(builtinOutline(SOURCES.starters[0])).toEqual({ fields: ['Customer name', 'Total'], slides: [] });
        expect(builtinOutline(SOURCES.starters[1])).toEqual({ fields: [], slides: ['The challenge', 'Thank you'] });
    });

    it('draws a built-in page from its own body: every field as its [label], a repeated row once, nothing to run', () => {
        const html = starterPaperHtml({
            id: 'invoice', name: 'Invoice', docType: 'invoice', css: 'h1 { color: var(--doc-accent); }',
            bodyHtml: '<h1>Invoice</h1><h2>{{customer.name}}</h2><table>{{#each lines}}<tr><td>{{description}}</td></tr>{{/each}}</table><p>{{other}}</p>',
            settings: { contract: { parameters: [{ key: 'customer.name', label: 'Customer <name>' }, { key: 'lines', label: 'Lines', fields: [{ key: 'description', label: 'Description' }] }] } },
        });
        expect(html).toContain('<h2>[Customer &lt;name&gt;]</h2>');
        expect(html).toContain('<tr><td>[Description]</td></tr>');
        expect(html).toContain('<p>[Other]</p>');
        expect(html).toContain('h1 { color: var(--doc-accent); }');
        expect(html).not.toContain('{{');
        // A deck is an outline, not a page: it has no picture of its own here.
        expect(starterPaperHtml({ id: 'pitch', name: 'Pitch', docType: 'presentation', bodyHtml: '# {{title}}' })).toBeNull();
        expect(starterPaperHtml({ id: 'x', name: 'X', docType: 'letter' })).toBeNull();
    });

    it('shows a template\'s gaps as the server\'s PDF does: [label], else the field\'s path made readable', () => {
        const labels = fieldLabels([{ key: 'customer.name', label: 'Customer name' }, { key: 'lines', label: 'Lines', fields: [{ key: 'item', label: 'Item <b>' }] }]);
        const html = showGaps('<h1>Report {{title}}</h1><p>{{ customer.name }}</p><ul>{{#each lines}}<li>{{item}}</li>{{/each}}</ul><p>{{customerContact}}</p>', labels);
        expect(html).toBe('<h1>Report [Title]</h1><p>[Customer name]</p><ul><li>[Item &lt;b&gt;]</li></ul><p>[Customer contact]</p>');
        expect(readablePath('customer.name')).toBe('Customer name');
        expect(readablePath('client_vat-number')).toBe('Client vat number');
        expect(showGaps('<p>No gaps</p>', new Map())).toBe('<p>No gaps</p>');
        expect(showGaps('<h1>[title]</h1><p>[customer.name] [Klaar]</p>', labels)).toBe('<h1>[Title]</h1><p>[Customer name] [Klaar]</p>');
    });

    it('leaves a page\'s scripts and styles as they are: a deck\'s viewer script keeps working', () => {
        const script = '<script>var f=[];f[k];f[d.index];var t="{{x}}"</script>';
        const style = '<style>a[href]{color:red}</style>';
        const html = showGaps(`<p>{{customer.name}}</p>${script}${style}<p>[title]</p><SCRIPT type="module">g[k]</SCRIPT>`, new Map());
        expect(html).toBe(`<p>[Customer name]</p>${script}${style}<p>[Title]</p><SCRIPT type="module">g[k]</SCRIPT>`);
        expect(showGaps('<p>{{a}}</p><script>f[k]', new Map())).toBe('<p>[A]</p><script>f[k]');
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
