import { afterEach, describe, expect, it } from 'vitest';
import { _resetScales, chartFormatWithScale, rememberScales, scaleOf, scalesKey, withScale } from './fieldScales';

const SOURCE = { kind: 'records', tableId: 'tbl_mod001' };

describe('fixed decimals of a model table\'s number fields', () => {
    afterEach(() => _resetScales());

    it('a records answer names them; a column over that table takes them unless it names its own', () => {
        rememberScales('tbl_mod001', { records: [], scales: { total: 2, bad: 99, worse: 'x' } });
        expect(scaleOf('tbl_mod001', 'total')).toBe(2);
        expect(scaleOf('tbl_mod001', 'bad')).toBeNull();
        expect(scalesKey('tbl_mod001')).toBe('{"total":2}');
        expect(withScale({ key: 'total', format: 'number' }, 'tbl_mod001')).toEqual({ key: 'total', format: 'number', formatOptions: { decimals: 2 } });
        expect(withScale({ key: 'total', format: 'number', formatOptions: { decimals: 0 } }, 'tbl_mod001').formatOptions).toEqual({ decimals: 0 });
        expect(withScale({ key: 'total', format: 'currency' }, 'tbl_mod001')).toEqual({ key: 'total', format: 'currency' });
        expect(withScale({ key: 'total', format: 'number' }, 'tbl_other')).toEqual({ key: 'total', format: 'number' });
    });

    it('an answer without scales changes nothing, and a chart takes the decimals its series share', () => {
        rememberScales('tbl_mod001', { records: [] });
        expect(scalesKey('tbl_mod001')).toBe('');
        rememberScales('tbl_mod001', { scales: { total: 2, avg: 2, n: 0 } });
        expect(chartFormatWithScale(undefined, SOURCE, ['total', 'avg'])).toEqual({ decimals: 2 });
        expect(chartFormatWithScale({ currency: 'EUR' }, SOURCE, ['total'])).toEqual({ currency: 'EUR', decimals: 2 });
        expect(chartFormatWithScale(undefined, SOURCE, ['total', 'n'])).toBeUndefined();
        expect(chartFormatWithScale({ decimals: 1 }, SOURCE, ['total'])).toEqual({ decimals: 1 });
        expect(chartFormatWithScale(undefined, { kind: 'dataset', id: 'd1' }, ['total'])).toBeUndefined();
    });
});
