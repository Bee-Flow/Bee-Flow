// The row filter of a mailbox file import, the editor's half (rowFilter.ts): the sentence for a
// filter that cannot run, and what it does to the rows of the looked-at file.

import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { filterKeeps, filterSampleRows, rowFilterError, sampleRowByHeader } from './rowFilter';

const t = ((_key: string, fallback: string, vars?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''))) as TranslateFn;
const HEADER = ['Code', 'Description', 'Net price'];
const ROWS = [['1', 'TORVEL SWITCH 2-way', '3.5'], ['2', 'VANTRO cable 3m', '12'], ['3', 'TORVEL SOCKET', '']];

describe('rowFilterError', () => {
    it('is quiet for an empty filter and one that reads row and fields', () => {
        expect(rowFilterError('', t)).toBeNull();
        expect(rowFilterError('pick(row.Description, ["SWITCH"]) != null && fields.price > 1', t)).toBeNull();
    });

    it('says where a filter cannot be read, and refuses another name', () => {
        expect(rowFilterError('row.Code +* 2', t)).toBe('The filter cannot be read: Unexpected token: * (at character 11)');
        expect(rowFilterError('steps.x == 1', t)).toBe('The filter reads "steps"; it reads row.<column in the file> and fields.<field key>.');
    });
});

describe('filterSampleRows', () => {
    it('keeps the rows the filter is true for, reading cells by header name, plain numbers as numbers', () => {
        const kept = (text: string) => filterSampleRows(text, HEADER, ROWS, [])?.map((o) => o.kept);
        expect(kept('pick(row.Description, ["SWITCH", "SOCKET"]) != null')).toEqual([true, false, true]);
        expect(kept('row["Net price"] > 5')).toEqual([false, true, false]);
        expect(kept('fields.code == "2"')).toEqual([false, false, false]);
        expect(filterSampleRows('fields.code == 2', HEADER, ROWS, [{ code: '1' }, { code: '2' }, { code: '3' }])?.map((o) => o.kept)).toEqual([false, true, false]);
    });

    it('leaves a row out when the filter fails on it, with the reason; nothing while the filter is empty or unreadable', () => {
        const [first] = filterSampleRows('range(0, row.Code * 100000) != null', HEADER, ROWS, []) || [];
        expect(first.kept).toBe(false);
        expect(first.error).toMatch(/range\(\)/);
        expect(filterSampleRows(' ', HEADER, ROWS, [])).toBeNull();
        expect(filterSampleRows('row.Code ==', HEADER, ROWS, [])).toBeNull();
    });

    it('reads empty cells as null and keeps the first column of a name', () => {
        expect(sampleRowByHeader(['A', 'B', 'A'], ['x', '', 'y'])).toEqual({ A: 'x', B: null });
        expect([true, 'x', 1, ['a']].map(filterKeeps)).toEqual([true, true, true, true]);
        expect([false, null, 0, '', []].map(filterKeeps)).toEqual([false, false, false, false, false]);
    });
});
