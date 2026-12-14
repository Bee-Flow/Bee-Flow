import { describe, expect, it } from 'vitest';
import { actionResult, actionResults } from './actionResult';

describe('action results sent to authored screens', () => {
    it('projects only declared fields of the current run, including false and zero', () => {
        const input = Object.assign(Object.create({ name: 'inherited' }), {
            title: 'North', cost: 0, expedited: false, note: null, employees: ['A', 'B'], extra: 'internal',
        });
        const fields = { title: 'string', cost: 'number', expedited: 'boolean', note: 'string', employees: 'string[]', name: 'string' };
        expect(actionResult({ fields }, input)).toEqual({
            title: 'North', cost: 0, expedited: false, note: null, employees: ['A', 'B'], name: null,
        });
        expect(actionResult({ fields }, [input])).toBeNull();
    });

    it('keeps JSON only where explicitly declared and rejects invalid values', () => {
        const reply = { name: { hidden: true }, score: Infinity, ids: ['A', { hidden: true }], detail: { nested: true } };
        expect(actionResult({ fields: { name: 'string', score: 'number', ids: 'string[]', detail: 'json' } }, reply)).toEqual({
            name: null, score: null, ids: null, detail: reply.detail,
        });
        expect(actionResult({ type: 'string' }, reply)).toBeNull();
        expect(actionResult({ type: 'date' }, '2026-03-19')).toBe('2026-03-19');
        expect(actionResult({ type: 'json' }, reply)).toEqual(reply);
        expect(actionResult(null, reply)).toBeNull();
    });

    it('takes contracts only from sequences in the current definition', () => {
        expect(actionResults(undefined).size).toBe(0);
        const shape = { type: 'number' };
        const results = actionResults({ a: { kind: 'sequence' }, b: { kind: 'sequence', resultShape: shape }, c: { kind: 'navigate', resultShape: shape } });
        expect([...results]).toEqual([['b', shape]]);
    });
});
