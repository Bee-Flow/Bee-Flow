import { describe, expect, it } from 'vitest';
import { askText, exampleRows, personalAmong, typedExamples, valueOf, worthShowing, formulaProblem } from './columnProposalModel';

const t = (_key: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));
const ROWS = [{ full_name: 'Anna Jansen', city: 'Utrecht', amount: 4 }, { full_name: 'Bram Visser', city: null, amount: 5 }, { full_name: 'Cor Bakker', city: 'Delft', amount: 6 }];

describe('the column panel model', () => {
    it('keeps only the rows a result was typed for, with their values as they are', () => {
        const ex = typedExamples(ROWS, { 0: 'Jansen', 2: '  ', 1: 'Visser' });
        expect(ex).toEqual([
            { values: { full_name: 'Anna Jansen', city: 'Utrecht', amount: 4 }, output: 'Jansen' },
            { values: { full_name: 'Bram Visser', city: null, amount: 5 }, output: 'Visser' },
        ]);
        expect(exampleRows(Array.from({ length: 9 }, (_x, i) => ({ i })))).toHaveLength(5);
        expect(valueOf({ a: 1 })).toBe('{"a":1}');
        expect(valueOf(undefined)).toBeNull();
    });

    it('drafts a request that holds the description and the examples, never the values of a personal column', () => {
        const examples = typedExamples(ROWS, { 0: 'Jansen', 1: 'Visser' });
        const text = askText(t, { name: 'last_name', table: 'People', step: 1, description: ' the last name from the full name ', examples, personal: new Set(['full_name']) });
        expect(text.split('\n')[0]).toBe('Add a column "last_name" to "People" after step 1: the last name from the full name');
        expect(text).toContain('- city = "Utrecht", amount = 4 → "Jansen"');
        expect(text).not.toContain('Anna');
        expect(text.includes('Bram Visser')).toBe(false);
        expect(personalAmong(['full_name', 'city', 'amount'], new Set(['full_name']))).toEqual(['full_name']);
    });

    it('is the description alone when no example is left once the personal columns are out', () => {
        const examples = typedExamples([{ full_name: 'Anna Jansen' }], { 0: 'Jansen' });
        expect(askText(t, { name: '', table: 'People', step: 2, description: 'the last name', examples, personal: new Set(['full_name']) })).toBe('Add a column "…" to "People" after step 2: the last name');
    });

    it('keeps only the columns the panel shows in an example, and shows only the suggestions that give every result typed', () => {
        const wide = [{ id: 'rw_1', created_at: '2026-01-01', full_name: 'Anna Jansen', amount: 4 }];
        expect(typedExamples(wide, { 0: 'x' }, ['full_name', 'amount'])).toEqual([{ values: { full_name: 'Anna Jansen', amount: 4 }, output: 'x' }]);
        const all = [{ matched: 4, of: 5, n: 'a' }, { matched: 5, of: 5, n: 'b' }, { matched: 5, of: 5, n: 'c' }, { matched: 5, of: 5, n: 'd' }, { matched: 5, of: 5, n: 'e' }];
        expect(worthShowing(all).map((s) => s.n)).toEqual(['b', 'c', 'd']);
        expect(worthShowing([{ matched: 3, of: 5, n: 'a' }, { matched: 2, of: 5, n: 'b' }]).map((s) => s.n)).toEqual(['a']);
        expect(worthShowing([])).toEqual([]);
    });

    it('words the two usual mistakes of a typed formula in the session language and leaves any other sentence as the server said it', () => {
        expect(formulaProblem(t, '"nothing_here" is not a column at this step')).toBe('"nothing_here" is not a column of this step.');
        expect(formulaProblem(t, 'reverse() is not a function here; allowed: coalesce, abs')).toBe('reverse() is not a function you can use here.');
        expect(formulaProblem(t, 'the expression is empty')).toBe('the expression is empty');
    });
});
