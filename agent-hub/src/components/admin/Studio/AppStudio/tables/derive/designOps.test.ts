import { describe, expect, it } from 'vitest';

import { addFallbackRule, addHandField, removeField, renameField, replaceRule, setFieldType, setRuleKind } from './designOps';
import type { DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const BEFORE: ModelTable = { id: 'tbl_parts', key: 'parts', name: 'Parts', fields: [{ id: 'fld_d', key: 'description', name: 'Description', type: 'text' }] };
const SPEEDS: DeriveRule = { id: 'dr_speed01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const design = () => ({
    tables: [{ ...BEFORE, fields: [...(BEFORE.fields || []), { id: 'fld_s', key: 'speeds', name: 'Speeds', type: 'number' }] }],
    rules: [SPEEDS, { ...SPEEDS, id: 'dr_speed02', when: { field: 'speeds', op: 'isNull' as const } }],
});

describe('editing the wizard\'s draft', () => {
    it('renames a field and changes its type, by key', () => {
        const renamed = renameField(design(), 'tbl_parts', 'speeds', 'Gears');
        expect(renamed.tables[0].fields?.[1]).toMatchObject({ key: 'speeds', name: 'Gears' });
        const typed = setFieldType(design(), 'tbl_parts', 'speeds', 'select');
        expect(typed.tables[0].fields?.[1]).toMatchObject({ type: 'select', options: [] });
    });

    it('swaps a rule\'s kind and keeps its id, source, field and condition', () => {
        const next = setRuleKind(design(), 'dr_speed02', 'keywords');
        expect(next.rules[1]).toMatchObject({ id: 'dr_speed02', kind: 'keywords', from: 'description', target: 'speeds', when: { field: 'speeds', op: 'isNull' } });
        expect(next.rules[1].patterns).toBeUndefined();
        expect(replaceRule(design(), { ...SPEEDS, patterns: ['x'] }).rules[0].patterns).toEqual(['x']);
    });

    it('removes a field the wizard made with every rule that fills it; a field the table had stays', () => {
        const gone = removeField(design(), 'tbl_parts', 'speeds', BEFORE);
        expect(gone.rules).toEqual([]);
        expect(gone.tables[0].fields?.map((f) => f.key)).toEqual(['description']);
        const kept = removeField({ ...design(), rules: [{ ...SPEEDS, target: 'description' }] }, 'tbl_parts', 'description', BEFORE);
        expect(kept.tables[0].fields?.map((f) => f.key)).toEqual(['description', 'speeds']);
        expect(kept.rules).toEqual([]);
    });

    it('adds a fallback rule after the field\'s own', () => {
        const d = { ...design(), rules: [SPEEDS, { id: 'dr_other01', kind: 'expr' as const, target: 'x', expr: '1' }] };
        const next = addFallbackRule(d, 'speeds', 'description');
        expect(next.rules.map((r) => r.target)).toEqual(['speeds', 'speeds', 'x']);
        expect(next.rules[1]).toMatchObject({ kind: 'regex', from: 'description', when: { field: 'speeds', op: 'isNull' } });
    });

    it('adds a field by hand with a rule that finds it in the column', () => {
        const res = addHandField(design(), 'tbl_parts', 'Frame size', 'description');
        expect(res.key).toBe('frame_size');
        expect(res.design.tables[0].fields?.at(-1)).toMatchObject({ key: 'frame_size', name: 'Frame size', type: 'text' });
        expect(res.design.rules.at(-1)).toMatchObject({ kind: 'regex', from: 'description', target: 'frame_size' });
    });
});
