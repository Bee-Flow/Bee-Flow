/**
 * The questions a saved session or a stream event hands back, cleaned for the card: a malformed
 * question drops out, and so does a malformed change of a confirmation card.
 */
import { describe, expect, it } from 'vitest';
import { cleanReviewQuestions } from './session';

describe('cleanReviewQuestions', () => {
    it('keeps only well-formed changes, with their four fields', () => {
        const out = cleanReviewQuestions([{
            id: 'confirm_1', prompt: 'Change?', options: ['Apply', 'Leave'],
            changes: [
                { test: 't', path: 'vars.a', before: 'is 1', after: 'is 2', extra: 'dropped' },
                { test: 't', path: 'vars.b', before: 'is 1' },
                { test: 3, path: 'vars.c', before: 'is 1', after: 'is 2' },
                null,
                'text',
            ],
        }]);
        expect(out).toEqual([{ id: 'confirm_1', prompt: 'Change?', options: ['Apply', 'Leave'], changes: [{ test: 't', path: 'vars.a', before: 'is 1', after: 'is 2' }] }]);
    });

    it('drops a changes field that is no list or holds nothing usable; a malformed question drops out', () => {
        expect(cleanReviewQuestions([{ id: 'q', prompt: 'P', options: [], changes: 'x' }])).toEqual([{ id: 'q', prompt: 'P', options: [] }]);
        expect(cleanReviewQuestions([{ id: 'q', prompt: 'P', options: [], changes: [{}] }])).toEqual([{ id: 'q', prompt: 'P', options: [] }]);
        expect(cleanReviewQuestions([{ id: 'q', options: [] }])).toBeNull();
    });
});
