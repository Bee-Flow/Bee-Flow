import { describe, expect, it } from 'vitest';

import type { TranslateFn } from '@/hooks/useTranslation';

import {
    countValues, droppedLine, fieldColumns, highlightParts, kindChoice, ruleLine, rowsOfValues, splittableFields, takeProposal, takeRefinement, withChoiceOptions,
} from './wizardModel';
import { buildDetailsTable, offersDetails, DETAILS_OFFER_FIELDS } from './detailsTable';
import { deriveOf } from './deriveModel';
import { applyWizard } from './wizardApply';
import type { DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const t = ((_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m))) as TranslateFn;

const PARTS: ModelTable = {
    id: 'tbl_parts', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_a', key: 'article', name: 'Article', type: 'number' },
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_n', key: 'notes', name: 'Notes', type: 'richtext' },
        { id: 'fld_k', key: 'kind', name: 'Kind', type: 'select', options: ['bike'] },
        { id: 'fld_r', key: 'shop', name: 'Shop', type: 'relation', relation: { table: 'tbl_shops' } },
    ],
};
const SPEEDS: DeriveRule = { id: 'dr_speed01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const MAKER: DeriveRule = { id: 'dr_maker01', kind: 'keywords', from: 'description', target: 'maker', cases: [{ value: 'TORVEL', patterns: ['TORVEL'] }, { value: 'VANTRO', patterns: ['VANTRO'] }] };

describe('sample values', () => {
    it('offers text, long text and choice fields to split, nothing else', () => {
        expect(splittableFields(PARTS).map((f) => f.key)).toEqual(['description', 'notes', 'kind']);
    });

    it('counts the values, most frequent first, empty ones left out', () => {
        const rows = [{ description: 'A' }, { description: 'B' }, { description: 'B' }, { description: '' }, { description: null }, { description: 'C' }, { description: 'B' }];
        expect(countValues(rows, 'description')).toEqual([{ value: 'B', count: 3 }, { value: 'A', count: 1 }, { value: 'C', count: 1 }]);
        expect(countValues(rows, 'description', 1)).toEqual([{ value: 'B', count: 3 }]);
        expect(rowsOfValues([{ value: 'B', count: 3 }], 'description')).toEqual([{ description: 'B' }]);
    });
});

describe('a proposal into the draft', () => {
    it('adds the fields it needs, a choice field with its options, and its rules with ids of their own', () => {
        const taken = takeProposal([PARTS], 'tbl_parts', [{ ...SPEEDS, id: 'dr_same001' }], {
            rules: [{ ...MAKER, id: 'dr_same001' }],
            fields: [{ key: 'maker', name: 'Maker', type: 'select', options: ['TORVEL', 'VANTRO'] }, { key: 'description', name: 'Again', type: 'text' }],
            fill: { maker: 0.5 },
        });
        const maker = taken.tables[0].fields?.find((f) => f.key === 'maker');
        expect(maker).toMatchObject({ name: 'Maker', type: 'select', options: ['TORVEL', 'VANTRO'] });
        expect(taken.tables[0].fields?.filter((f) => f.key === 'description')).toHaveLength(1);
        expect(taken.rules.map((r) => r.target)).toEqual(['speeds', 'maker']);
        expect(new Set(taken.rules.map((r) => r.id)).size).toBe(2);
        const again = takeProposal(taken.tables, 'tbl_parts', taken.rules, { rules: [{ ...SPEEDS, id: 'dr_speed09' }], fields: [], fill: {} });
        expect(again.rules.at(-1)?.when).toEqual({ field: 'speeds', op: 'isNull' });
    });

    it('takes an improvement as fallback rules after the field\'s own, only for that field', () => {
        const rules = [SPEEDS, MAKER];
        const better = takeRefinement([PARTS], 'tbl_parts', rules, 'speeds', {
            rules: [{ id: 'dr_more001', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+) SPEED'] }, { ...MAKER, id: 'dr_other01' }],
            fields: [], fill: {},
        });
        expect(better.rules.map((r) => r.id)).toEqual(['dr_speed01', 'dr_more001', 'dr_maker01']);
        expect(better.rules[1].when).toEqual({ field: 'speeds', op: 'isNull' });
        expect(takeRefinement([PARTS], 'tbl_parts', rules, 'speeds', { rules: [], fields: [], fill: {} }).rules).toBe(rules);
    });

    it('gives a choice field the values its keywords rules give as options, keeping the ones it has', () => {
        const table = withChoiceOptions(PARTS, [{ ...MAKER, target: 'kind', otherwise: 'other' }]);
        expect(table.fields?.find((f) => f.key === 'kind')?.options).toEqual(['bike', 'TORVEL', 'VANTRO', 'other']);
        expect(withChoiceOptions(PARTS, [SPEEDS])).toBe(PARTS);
    });
});

describe('the preview grid', () => {
    it('has one column per field the rules fill, by name, with the rules that fill it', () => {
        const table = { ...PARTS, fields: [...(PARTS.fields || []), { id: 'fld_s', key: 'speeds', name: 'Speeds', type: 'number' }] };
        const fallback = { ...SPEEDS, id: 'dr_speed02', when: { field: 'speeds', op: 'isNull' as const } };
        const cols = fieldColumns(table, [SPEEDS, MAKER, fallback]);
        expect(cols.map((c) => [c.key, c.name, c.type, c.rules.length])).toEqual([['speeds', 'Speeds', 'number', 2], ['maker', 'maker', 'text', 1]]);
    });

    it('marks where a found value sits in the text, whatever the case', () => {
        expect(highlightParts('TORVEL RD5 11SPD', [11, 'torvel', null, ''])).toEqual([
            { text: 'TORVEL', hit: true }, { text: ' RD5 ', hit: false }, { text: '11', hit: true }, { text: 'SPD', hit: false },
        ]);
        expect(highlightParts('MERLOK BELL', ['VANTRO'])).toEqual([{ text: 'MERLOK BELL', hit: false }]);
    });
});

describe('plain words', () => {
    it('says a rule with the names of its fields, never their keys', () => {
        const table = { ...PARTS, fields: [...(PARTS.fields || []), { id: 'fld_s', key: 'speeds', name: 'Speeds', type: 'number' }] };
        expect(ruleLine(SPEEDS, table, t)).toBe('Speeds: found in Description');
        expect(ruleLine({ id: 'dr_x', kind: 'expr', target: 'speeds', expr: '1' }, table, t)).toBe('Speeds: worked out from the row');
        expect(kindChoice('keywords', t)).toBe('Choose a label when these words appear');
    });

    it('says a rule the proposal left out in the UI\'s own words: the field by its name and the kind, never the server\'s sentence', () => {
        const table = { ...PARTS, fields: [...(PARTS.fields || []), { id: 'fld_s', key: 'speeds', name: 'Speeds', type: 'number' }] };
        const fields = [{ key: 'size', name: 'Frame size', type: 'text' }];
        expect(droppedLine({ target: 'speeds', kind: 'code', reason: 'A proposal holds only regex, keywords, split and map rules.' }, table, fields, t))
            .toBe('Speeds: Work it out with a script');
        expect(droppedLine({ target: 'size', kind: 'regex', reason: 'It has nothing to match or no value to give.' }, table, fields, t)).toBe('Frame size: Find a number or code in the text');
        expect(droppedLine({ target: 'weight', kind: 'lookup', reason: 'x' }, table, fields, t)).toBe('weight: a kind of rule the wizard does not make');
        expect(droppedLine({ target: null, kind: null, reason: 'It is not a rule.' }, table, fields, t)).toBe('A rule without a field to fill');
    });
});

describe('a details table', () => {
    const draft: ModelTable = {
        ...PARTS,
        fields: [...(PARTS.fields || []), { id: 'fld_new1', key: 'speeds', name: 'Speeds', type: 'number' }, { id: 'fld_new2', key: 'maker', name: 'Maker', type: 'select', options: [] }],
    };

    it('is offered from a number of new fields on', () => {
        expect(offersDetails(DETAILS_OFFER_FIELDS - 1)).toBe(false);
        expect(offersDetails(DETAILS_OFFER_FIELDS)).toBe(true);
    });

    it('takes the new fields and their rules, linked back by a unique relation that goes with its row', () => {
        const res = buildDetailsTable([draft], { tableId: 'tbl_parts', name: 'Part details', before: PARTS, rules: [SPEEDS, MAKER] }, t);
        expect(res.error).toBeUndefined();
        const [parts, details] = res.tables;
        expect(parts.fields?.map((f) => f.key)).toEqual(['article', 'description', 'notes', 'kind', 'shop']);
        expect(details).toMatchObject({ name: 'Part details', key: 'part_details' });
        const [link, ...moved] = details.fields || [];
        expect(link).toMatchObject({ type: 'relation', unique: true, relation: { table: 'tbl_parts', onDelete: 'cascade' } });
        expect(moved.map((f) => f.key)).toEqual(['speeds', 'maker']);
        expect(res.set).toMatchObject({ destination: { kind: 'details', table: details.id, link: link.id }, rules: [SPEEDS, MAKER] });
        expect(res.set?.id).toMatch(/^ds_[a-z0-9]{6,12}$/);
        expect(res.stay).toEqual([]);
    });

    it('keeps a rule for a field the table had on the table, and refuses one that reads a moved field', () => {
        const toKind = { ...MAKER, id: 'dr_kind001', target: 'kind' };
        const kept = buildDetailsTable([draft], { tableId: 'tbl_parts', name: 'Part details', before: PARTS, rules: [SPEEDS, toKind] }, t);
        expect(kept.stay.map((r) => r.id)).toEqual(['dr_kind001']);
        expect(kept.set?.rules.map((r) => r.id)).toEqual(['dr_speed01']);
        const reads = buildDetailsTable([draft], { tableId: 'tbl_parts', name: 'Part details', before: PARTS, rules: [SPEEDS, { ...toKind, from: 'speeds' }] }, t);
        expect(reads.error).toBe('Kind reads Speeds, which moves to the details table. Keep the fields on this table, or let the rule read another field.');
        expect(buildDetailsTable([draft], { tableId: 'tbl_parts', name: ' ', before: PARTS, rules: [SPEEDS] }, t).error).toBe('Give the new table a name.');
    });

    it('goes into the model through the wizard\'s result: the table\'s own rules stay, the set is added', () => {
        const withOwn = { ...draft, derive: [{ id: 'dr_own0001', kind: 'expr' as const, target: 'article', expr: '1' }] };
        const res = applyWizard([withOwn], 'tbl_parts', [SPEEDS, MAKER], {}, { t, destination: { kind: 'details', name: 'Part details', before: PARTS } });
        expect(res.error).toBeUndefined();
        expect(deriveOf(res.tables[0]).map((r) => r.id)).toEqual(['dr_own0001']);
        expect(res.tables[0].deriveDetails).toEqual([expect.objectContaining({ destination: expect.objectContaining({ kind: 'details', table: res.tables[1].id }) })]);
        expect(res.tables[1].fields?.find((f) => f.key === 'maker')?.options).toEqual(['TORVEL', 'VANTRO']);
    });

    it('refuses a list of values for a field that moved to the details table', () => {
        const res = applyWizard([draft], 'tbl_parts', [SPEEDS, MAKER], { maker: 'Makers' }, { t, destination: { kind: 'details', name: 'Part details', before: PARTS } });
        expect(res.error).toBe('Makers reads Maker, which moves to the details table. Keep the fields on this table, or let the rule read another field.');
    });

    it('fields on this table get the options of their keywords rules too', () => {
        const res = applyWizard([draft], 'tbl_parts', [MAKER], {}, { t });
        expect(res.tables[0].fields?.find((f) => f.key === 'maker')?.options).toEqual(['TORVEL', 'VANTRO']);
    });
});
