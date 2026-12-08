import { describe, expect, it } from 'vitest';

import {
    addFieldToTable, applyWizard, linkableKeys, withFreshIds, buildLinkedTable, deriveChanged, deriveOf, derivedFieldKeys, distinctRows, fillPercent,
    mapFromText, modelChanges, moveRule, newRule, patternsFromText, ruleProblems, ruleSummary, rowsFromLines,
    textFromMap, withDerive,
} from './deriveModel';
import type { DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const PRICES: ModelTable = {
    id: 'tbl_prices', key: 'prices', name: 'Prices',
    fields: [
        { id: 'fld_a', key: 'article', name: 'Article', type: 'text' },
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_s', key: 'supplier', name: 'Supplier', type: 'text' },
        { id: 'fld_c', key: 'category', name: 'Category', type: 'text' },
        { id: 'fld_g', key: 'speeds', name: 'Speeds', type: 'number' },
    ],
};

describe('rule cards', () => {
    it('summarises a rule as target ← kind from source', () => {
        const rule: DeriveRule = { id: 'dr_aaaaaa', kind: 'keywords', from: 'description', target: 'category', cases: [] };
        expect(ruleSummary(rule)).toBe('category ← keywords from description');
        expect(ruleSummary({ id: 'dr_bbbbbb', kind: 'regex', from: 'description', target: 'speeds' })).toBe('speeds ← pattern from description');
        expect(ruleSummary({ id: 'dr_cccccc', kind: 'code', from: 'description', targets: ['category', 'speeds'] })).toBe('category, speeds ← code from description');
        expect(ruleSummary({ id: 'dr_dddddd', kind: 'expr', target: 'speeds', expr: '1' })).toBe('speeds ← expression');
        expect(ruleSummary({ id: 'dr_eeeeee', kind: 'map', from: 'description' })).toBe('… ← code list from description');
    });

    it('lists the fields the rules write, once each', () => {
        const rules: DeriveRule[] = [
            { id: 'dr_1', kind: 'regex', from: 'description', target: 'speeds' },
            { id: 'dr_2', kind: 'code', from: 'description', targets: ['category', 'speeds'] },
        ];
        expect(derivedFieldKeys(rules)).toEqual(['speeds', 'category']);
    });

    it('gives a new rule an id in the server shape and the inputs of its kind', () => {
        const rule = newRule('regex', 'description', 'speeds');
        expect(rule.id).toMatch(/^dr_[a-z0-9]{6,12}$/);
        expect(rule).toMatchObject({ kind: 'regex', from: 'description', target: 'speeds', patterns: [''], group: 1 });
        expect(newRule('code', 'description', 'speeds')).toMatchObject({ targets: ['speeds'] });
        expect('target' in newRule('code', 'description')).toBe(false);
    });

    it('moves a rule up and down, and not past the ends', () => {
        const rules = ['a', 'b', 'c'].map((id) => ({ id, kind: 'expr' as const }));
        expect(moveRule(rules, 2, -1).map((r) => r.id)).toEqual(['a', 'c', 'b']);
        expect(moveRule(rules, 0, -1)).toBe(rules);
        expect(moveRule(rules, 2, 1)).toBe(rules);
    });
});

describe('validation of an incomplete rule', () => {
    const fields = PRICES.fields || [];

    it('says what a fresh pattern rule still needs', () => {
        expect(ruleProblems(newRule('regex', 'description', 'speeds'), fields)).toEqual(['Add at least one pattern.']);
        expect(ruleProblems({ ...newRule('regex', 'description', 'speeds'), patterns: ['(\\d+)\\s*SPD'] }, fields)).toEqual([]);
    });

    it('needs a source and a target that are on the table', () => {
        const rule = { ...newRule('split', '', ''), separator: ' ', position: 0 };
        expect(ruleProblems(rule, fields)).toEqual(['Pick the field to read from.', 'Pick the field to fill.']);
        expect(ruleProblems({ ...rule, from: 'nope', target: 'gone' }, fields)).toEqual([
            'The field nope is not on this table.', 'The field gone is not on this table.',
        ]);
    });

    it('checks the inputs of each kind', () => {
        expect(ruleProblems(newRule('keywords', 'description', 'category'), fields)).toEqual(['Every value needs a name and at least one word or pattern.']);
        expect(ruleProblems({ ...newRule('split', 'description', 'category'), separator: '' }, fields)).toEqual(['Say what separates the parts.']);
        expect(ruleProblems(newRule('map', 'description', 'category'), fields)).toEqual(['Add at least one code with its label.']);
        expect(ruleProblems(newRule('expr', '', 'category'), fields)).toEqual(['Write the expression.']);
        expect(ruleProblems({ ...newRule('code', 'description'), code: 'function derive(row) { return {}; }' }, fields)).toEqual(['Pick the field to fill.']);
    });
});

describe('text forms', () => {
    it('reads one pattern per line', () => {
        expect(patternsFromText('BIKE\n\n  EBIKE \n')).toEqual(['BIKE', 'EBIKE']);
    });

    it('reads a code list as code = label lines', () => {
        const values = mapFromText('L = lights\nR=rack\n\nX');
        expect(values).toEqual({ L: 'lights', R: 'rack', X: 'X' });
        expect(mapFromText(textFromMap(values))).toEqual(values);
    });
});

describe('samples', () => {
    it('keeps rows whose source value differs, without empty ones', () => {
        const rows = [{ d: 'A' }, { d: 'A' }, { d: '' }, { d: null }, { d: 'B' }, { d: 'C' }];
        expect(distinctRows(rows, 'd', 2)).toEqual([{ d: 'A' }, { d: 'B' }]);
        expect(rowsFromLines('x\n\n y ', 'd')).toEqual([{ d: 'x' }, { d: 'y' }]);
        expect(fillPercent(0.873)).toBe('87%');
        expect(fillPercent(undefined)).toBe('–');
    });
});

describe('model changes', () => {
    it('puts rules on a table and removes the key when there are none', () => {
        const rule = newRule('expr', '', 'speeds');
        const withRule = withDerive(PRICES, [rule]);
        expect(deriveOf(withRule)).toEqual([rule]);
        expect('derive' in withDerive(withRule, [])).toBe(false);
        expect(deriveChanged(withRule, PRICES)).toBe(true);
        expect(deriveChanged(PRICES, { ...PRICES })).toBe(false);
    });

    it('adds a target field with a free key', () => {
        const { tables, field } = addFieldToTable([PRICES], 'tbl_prices', { name: 'Category', type: 'text' });
        expect(field).toMatchObject({ key: 'category_2', name: 'Category', type: 'text' });
        expect(tables[0].fields?.at(-1)).toBe(field);
        expect(addFieldToTable([PRICES], 'tbl_prices', { name: '  ', type: 'text' }).field).toBeNull();
    });

    it('builds a linked table, its relation and the link rule', () => {
        const res = buildLinkedTable([PRICES], { tableId: 'tbl_prices', from: 'supplier', tableName: 'Suppliers' });
        expect(res.error).toBeUndefined();
        expect(res.table).toMatchObject({ key: 'suppliers', name: 'Suppliers' });
        expect(res.table?.fields).toEqual([expect.objectContaining({ key: 'name', name: 'Supplier', type: 'text', unique: true })]);
        expect(res.relationField).toMatchObject({ type: 'relation', relation: { table: res.table?.id } });
        expect(res.rule).toMatchObject({
            kind: 'link', from: 'supplier', target: res.relationField?.key, table: res.table?.id, matchField: 'name', create: true,
        });
        expect(res.tables).toHaveLength(2);
        expect(res.tables[0].fields?.at(-1)).toBe(res.relationField);
    });

    it('refuses a linked table without a name', () => {
        const res = buildLinkedTable([PRICES], { tableId: 'tbl_prices', from: 'supplier', tableName: ' ' });
        expect(res.error).toBe('Give the new table a name.');
        expect(res.tables).toEqual([PRICES]);
    });

    it('lists the new tables, fields, relations and rules of a draft', () => {
        const linked = buildLinkedTable([PRICES], { tableId: 'tbl_prices', from: 'supplier', tableName: 'Suppliers' });
        const { tables, field } = addFieldToTable(linked.tables, 'tbl_prices', { name: 'Lights', type: 'text' });
        const rule = { ...newRule('regex', 'description', 'lights'), patterns: ['(\\d)L'] };
        const after = tables.map((tb) => (tb.id === 'tbl_prices' ? withDerive(tb, [rule, linked.rule as DeriveRule]) : tb));
        const changes = modelChanges([PRICES], after, 'tbl_prices');
        expect(changes.newTables.map((tb) => tb.name)).toEqual(['Suppliers']);
        expect(changes.newFields.map((e) => e.field)).toEqual([field]);
        expect(changes.newRelations.map((e) => e.target?.name)).toEqual(['Suppliers']);
        expect(changes.newRules.map((r) => r.kind)).toEqual(['regex', 'link']);
    });
});

describe('the wizard result', () => {
    it('appends the new rules after the table own rules, then the link rules', () => {
        const own = { ...newRule('expr', '', 'speeds'), expr: '1' };
        const start = [withDerive(PRICES, [own])];
        const rule = { ...newRule('keywords', 'description', 'category'), cases: [{ value: 'bike', patterns: ['BIKE'] }] };
        const { tables, error } = applyWizard(start, 'tbl_prices', [rule], { category: 'Categories' });
        expect(error).toBeUndefined();
        const rules = deriveOf(tables.find((tb) => tb.id === 'tbl_prices'));
        expect(rules.map((r) => r.kind)).toEqual(['expr', 'keywords', 'link']);
        expect(rules[2]).toMatchObject({ from: 'category', table: tables[1].id });
        expect(tables[1].name).toBe('Categories');
    });

    it('leaves the model alone when a linked table has no name', () => {
        const { tables, error } = applyWizard([PRICES], 'tbl_prices', [], { supplier: '' });
        expect(error).toBe('Give the new table a name.');
        expect(tables).toEqual([PRICES]);
    });

    it('gives a proposed rule a fresh id when the table has it already', () => {
        const taken = [{ id: 'dr_same01', kind: 'expr' as const }];
        const [fresh] = withFreshIds([{ id: 'dr_same01', kind: 'expr' }], taken);
        expect(fresh.id).not.toBe('dr_same01');
        expect(fresh.id).toMatch(/^dr_[a-z0-9]{8}$/);
    });

    it('offers a linked table for text fields only', () => {
        expect(linkableKeys(PRICES, ['supplier', 'speeds', 'supplier', 'nope'])).toEqual(['supplier']);
    });
});
