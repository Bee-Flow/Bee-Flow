import { describe, expect, it } from 'vitest';
import { cleanReviewQuestions } from './session';

describe('cleanReviewQuestions', () => {
    const question = { id: 'confirm_1', prompt: 'Change?', options: ['Apply', 'Leave'] };
    const change = { test: 't', path: 'vars.a', before: 'is 1', after: 'is 2' };
    it('keeps all four fields of a complete change, and supports ordinary questions', () => {
        const out = cleanReviewQuestions([{
            ...question, changes: [{ ...change, extra: 'dropped' }],
        }]);
        expect(out).toEqual([{ ...question, changes: [change] }]);
        expect(cleanReviewQuestions([question])).toEqual([question]);
        expect(cleanReviewQuestions([])).toBeNull();
    });

    it.each([
        { changes: 'x' }, { changes: [{}] }, { changes: [change, null] },
        { changes: [change, { ...change, test: 3 }] }, { prompt: null }, { options: ['Apply', null] },
    ])('declines the entire incomplete decision (%j)', invalid => {
        expect(cleanReviewQuestions([question, { ...question, ...invalid }])).toMatchObject([{ incomplete: true, options: [] }]);
    });
});
