import { describe, expect, it } from 'vitest';

import { newRule, ruleProblems, ruleTargets } from './deriveModel';
import { removeField } from './designOps';
import { formulaDesign, formulaError, formulaKeys, formulaTypes, previewFormula, suggestedType } from './splitFormula';
import type { ModelTable } from '../tablesManagerModel';

const PARTS: ModelTable = {
    id: 'tbl_parts', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_m', key: 'maker', name: 'Maker', type: 'text' },
    ],
};
const SPLIT = '{ maker: word(value, 1), current_a: unit(value, "A"), white: pick(value, ["WHITE"]) != null }';

describe('split formula, pure', () => {
    it('reads the keys of the object the formula gives, also through ?: and ??', () => {
        expect(formulaKeys(SPLIT)).toEqual(['maker', 'current_a', 'white']);
        expect(formulaKeys('value == null ? { a: 1 } : { a: 2, b: 3 }')).toEqual(['a', 'b']);
        expect(formulaKeys('{ a: ')).toEqual([]);
    });

    it('says why a formula cannot be used yet', () => {
        expect(formulaError(SPLIT, 'description')).toBeNull();
        expect(formulaError('', 'description')).toBe('Write the formula.');
        expect(formulaError('{ a: nope(value) }', 'description')).toMatch(/^The formula cannot be read: Unknown function: nope/);
        expect(formulaError('word(value, 1)', 'description')).toMatch(/gives an object/);
        expect(formulaError('{ "Bad Key": 1 }', 'description')).toMatch(/Field "Bad Key"/);
        expect(formulaError('{ description: 1 }', 'description')).toMatch(/cannot fill the column it reads/);
    });

    it('works the formula out on the sample values, a failure per row', () => {
        const rows = previewFormula(SPLIT, ['TORVEL 310.04 SWITCH 16A WHITE', 'VANTRO socket'], 'description', ['maker', 'current_a', 'white']);
        expect(rows.map((r) => r.out)).toEqual([
            { maker: 'TORVEL', current_a: 16, white: true },
            { maker: 'VANTRO', current_a: null, white: false },
        ]);
        expect(rows.every((r) => r.error === null)).toBe(true);
        const failing = previewFormula('value == "x" ? "no object" : { a: 1 }', ['x', 'y'], 'description', ['a']);
        expect(failing.map((r) => r.error)).toEqual(['not an object', null]);
    });

    it('suggests a type from the results', () => {
        expect(suggestedType([16, null, 2.5])).toBe('number');
        expect(suggestedType([true, false])).toBe('bool');
        expect(suggestedType(['TORVEL', 2])).toBe('text');
        expect(suggestedType([null])).toBe('text');
    });

    it('takes the type the formula says when no sample value has one, never over what the values show', () => {
        const types = formulaTypes('{ amps: unit(value, "A") ?? number(regexExtract(value, "C(\\d+)")), poles: hasDigit(value) ? unit(value, "P") : null, maker: word(value, 1), mixed: unit(value, "A") ?? word(value, 2) }');
        expect(types).toEqual({ amps: 'number', poles: 'number' });
        expect(suggestedType([null, null], types.amps)).toBe('number');
        expect(suggestedType(['16'], types.amps)).toBe('text');
        expect(formulaTypes('{ a: (')).toEqual({});
    });

    it('infers a number through nullish and conditional branches when the sample is empty', () => {
        expect(formulaTypes('{ amps: null ?? unit(value, "A") }')).toEqual({ amps: 'number' });
        expect(formulaTypes('hasDigit(value) ? { amps: unit(value, "A") } : null')).toEqual({ amps: 'number' });
        expect(formulaTypes('hasDigit(value) ? { amps: unit(value, "A") } : { amps: word(value, 1) }')).toEqual({});
    });

    it('makes one formula rule and a field for every key the table lacks; nothing while it cannot be used', () => {
        const d = formulaDesign({ tables: [PARTS], tableId: 'tbl_parts', from: 'description', formula: SPLIT, ruleId: 'dr_form0001', specs: { white: { name: 'Is white' } }, types: { current_a: 'number', white: 'bool' } });
        expect(d.rules).toEqual([{ id: 'dr_form0001', kind: 'formula', from: 'description', formula: SPLIT, targets: ['maker', 'current_a', 'white'] }]);
        const fields = d.tables[0].fields || [];
        expect(fields.map((f) => [f.key, f.name, f.type])).toEqual([
            ['description', 'Description', 'text'], ['maker', 'Maker', 'text'], ['current_a', 'Current a', 'number'], ['white', 'Is white', 'bool'],
        ]);
        expect(ruleProblems(d.rules[0], fields)).toEqual([]);
        expect(formulaDesign({ tables: [PARTS], tableId: 'tbl_parts', from: 'description', formula: '{ a: ', ruleId: 'dr_x', specs: {}, types: {} }).rules).toEqual([]);
    });

    it('a formula rule outside the wizard: new, its targets, and a field removed from them', () => {
        const rule = newRule('formula', 'description', 'maker');
        expect(rule).toMatchObject({ kind: 'formula', from: 'description', formula: '{ maker: word(value, 1) }', targets: ['maker'] });
        expect(rule.target).toBeUndefined();
        expect(ruleTargets({ ...rule, targets: ['maker', 'code'] })).toEqual(['maker', 'code']);
        expect(ruleProblems({ ...rule, formula: ' ' }, PARTS.fields || [])).toContain('Write the formula.');
        const after = removeField({ tables: [PARTS], rules: [{ ...rule, targets: ['maker', 'code'] }] }, 'tbl_parts', 'code', PARTS);
        expect(after.rules.map((r) => r.targets)).toEqual([['maker']]);
    });
});
