import { describe, expect, it } from 'vitest';
import {
    duplicateInputs, exampleSpec, expectPaths, expectsOf, freshInputName, inputsOf, shownValue, typedValue, withExpects, withInputs, withItem,
} from './specForm';
import type { Spec } from './specForm';

describe('the simple form of a test', () => {
    it('shows text that reads as a number, true or null in quotes, so it stays text', () => {
        for (const text of ['1234', 'true', 'null', ' 12']) {
            expect(shownValue(text)).toBe(JSON.stringify(text));
            expect(typedValue(shownValue(text))).toBe(text);
        }
        expect(shownValue('ACME')).toBe('ACME');
        expect(shownValue(1234)).toBe('1234');
        expect(typedValue('1234')).toBe(1234);
    });

    it('changes only the row the person edited: the other values keep their type', () => {
        const spec: Spec = { scope: { form: { code: '1234', on: 'true', amount: 5 } }, expect: [{ path: 'vars.code', op: 'is', value: '1234' }, { path: 'ok', op: 'is', value: true }] };
        const rows = inputsOf(spec).map((r) => (r.name === 'amount' ? { ...r, value: '6' } : r));
        expect(withInputs(spec, rows).scope).toEqual({ form: { code: '1234', on: 'true', amount: 6 } });
        const checks = expectsOf(spec).map((r, i) => (i === 1 ? { ...r, op: 'isNot' } : r));
        expect(withExpects(spec, checks).expect).toEqual([{ path: 'vars.code', op: 'is', value: '1234' }, { path: 'ok', op: 'isNot', value: true }]);
    });

    it('keeps what it shows no row for: a scope key typed in the JSON view, an item that is no object', () => {
        const spec: Spec = { scope: { form: { a: 1 }, item: 'row-7', value: 'won', extra: { x: 1 } } };
        const rows = inputsOf(spec).map((r) => ({ ...r, value: '2' }));
        expect(withInputs(spec, rows).scope).toEqual({ form: { a: 2 }, item: 'row-7', value: 'won', extra: { x: 1 } });
    });

    it('marks a second row with the same place and name, and offers a new row a free name', () => {
        const rows = [{ where: 'form' as const, name: 'value2', value: '' }, { where: 'vars' as const, name: 'value2', value: '' }, { where: 'form' as const, name: 'value2', value: '' }];
        expect([...duplicateInputs(rows)]).toEqual([2]);
        expect(freshInputName(rows.slice(0, 1), 'form')).toBe('value3');
    });
});

describe('a test per action kind', () => {
    const action = (stepKinds: string[], mockable: Array<{ path: string; kind: string; resultVar?: string }> = []) => ({ id: 'a', name: null, kind: 'sequence', stepCount: stepKinds.length, stepKinds, mockable });

    it('offers to check what the action does: rows it writes, mail it sends, what else it starts', () => {
        expect(expectPaths(action(['create_record']))).toEqual(['ok', 'result', 'wouldWrite.count', 'stopped']);
        expect(expectPaths(action(['send_email']))).toEqual(['ok', 'result', 'sent.count', 'stopped']);
        expect(expectPaths(action(['run_automation']))).toContain('effects.count');
        // An AI step is answered by the test, so it is no effect; its answer is a choice.
        const ai = expectPaths(action(['ai_generate'], [{ path: 'steps[0]', kind: 'ai_generate', resultVar: 'draft' }]));
        expect(ai).not.toContain('effects.count');
        expect(ai).toEqual(expect.arrayContaining(['vars.draft', 'steps[0].result']));
    });

    it('starts a new test from an example that checks what the action is for, with the AI steps answered', () => {
        expect(exampleSpec(action(['update_record']), 'x')).toEqual({ scope: {}, mock: {}, expect: [{ path: 'ok', op: 'is', value: true }, { path: 'wouldWrite.count', op: 'gte', value: 1 }] });
        expect(exampleSpec(action(['ai_generate', 'send_email'], [{ path: 'steps[0]', kind: 'ai_generate' }]), 'An answer')).toEqual({
            scope: {}, mock: { 'steps[0]': 'An answer' }, expect: [{ path: 'ok', op: 'is', value: true }, { path: 'sent.count', op: 'gte', value: 1 }],
        });
        expect(exampleSpec(undefined, 'x').expect).toEqual([{ path: 'ok', op: 'is', value: true }]);
    });

    it('a row of the app becomes the item the run starts with, and the form shows its fields', () => {
        const spec = withItem({ scope: { form: { note: 'x' } } }, { id: 'rec_1', title: 'Big deal' });
        expect(spec.scope).toEqual({ form: { note: 'x' }, item: { id: 'rec_1', title: 'Big deal' } });
        expect(inputsOf(spec).filter((r) => r.where === 'item').map((r) => r.name)).toEqual(['id', 'title']);
        // Only the row's id and its table's own fields are stored in the test, never the system columns.
        const row = { id: 'rec_1', title: 'Big deal', created_at: '2026-12-01', updated_by: 'usr_9', owner_id: 'usr_9' };
        expect(withItem({}, row, ['title']).scope).toEqual({ item: { id: 'rec_1', title: 'Big deal' } });
        expect(withItem({}, row).scope).toEqual({ item: { id: 'rec_1', title: 'Big deal' } });
    });
});
