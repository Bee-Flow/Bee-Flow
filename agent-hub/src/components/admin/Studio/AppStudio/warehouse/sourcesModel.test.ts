import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { refusalText } from './sourcesModel';

const t = (_key: string, fallback: string, vars?: Record<string, unknown>): string =>
    fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''));

describe('refusalText', () => {
    it('names the reasons a refused save lists, never an empty sentence', () => {
        const e = new ApiError('The column pairs.klant cannot change from text to relation in place.', {
            status: 422, body: { code: 'invalid_recipe', details: { errors: ['The column pairs.klant cannot change from text to relation in place.', 'tables[3]: the field "x" is no column of its recipe'] } },
        });
        expect(refusalText(e, t)).toBe('That did not work: The column pairs.klant cannot change from text to relation in place.; tables[3]: the field "x" is no column of its recipe');
    });
    it('takes the listed reason when the message is only a status, and says so when there is none', () => {
        expect(refusalText(new ApiError('HTTP 422', { status: 422, body: { details: { errors: ['a reason'] } } }), t)).toBe('That did not work: a reason');
        expect(refusalText(new ApiError('', { status: 422, body: {} }), t)).toBe('That did not work: the server gave no reason');
    });
});
