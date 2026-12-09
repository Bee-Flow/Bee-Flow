// The words of an imported file's counts (mailboxImportLogText.ts): the times a derive rule could
// not fill its field show after the rows, and only when there were any.

import { describe, expect, it } from 'vitest';
import { countsText, failureLines, filterFailureLines } from './mailboxImportLogText';
import type { MailFileImportEntry } from '@/api/queries/mailFileImportLog';
import type { TranslateFn } from '@/hooks/useTranslation';

const t = ((_key: string, fallback: string, vars?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''))) as TranslateFn;
const entry = (counts: MailFileImportEntry['counts']): MailFileImportEntry => ({ id: '1', file: 'list.csv', outcome: 'imported', rows: 10, code: null, message: null, at: null, counts });

describe('countsText', () => {
    it('names the times a rule could not fill its field', () => {
        const text = countsText(entry({ total: 10, inserted: 10, updated: 0, unchanged: 0, deriveErrors: 4 }), t);
        expect(text).toContain('10 rows: 10 new');
        expect(text).toContain('4 times a rule could not fill its field, left empty');
    });

    it('names the rows the row filter left out, only when it left any out', () => {
        expect(countsText(entry({ total: 40, inserted: 12, updated: 0, unchanged: 0, filtered: 28 }), t)).toContain('28 rows left out by the filter');
        expect(countsText(entry({ total: 40, inserted: 40, updated: 0, unchanged: 0, filtered: 0 }), t)).not.toContain('filter');
    });

    it('says nothing about rules when none failed', () => {
        expect(countsText(entry({ total: 10, inserted: 10, updated: 0, unchanged: 0, deriveErrors: 0 }), t)).not.toContain('rule');
    });
});

describe('failureLines', () => {
    it('names the row, the field (or the rule when it fills several) and why', () => {
        const lines = failureLines(entry({ deriveErrors: 2, deriveFailures: [
            { row: 12, rule: 'dr_speeds01', field: 'speeds', reason: 'the value is not a whole number' },
            { row: 40, rule: 'dr_code0001', field: null, reason: 'the code returned no object' },
        ] }), t);
        expect(lines).toEqual(['Row 12, speeds: the value is not a whole number', 'Row 40, rule dr_code0001: the code returned no object']);
    });

    it('is empty for a file without failures', () => {
        expect(failureLines(entry({ deriveErrors: 0 }), t)).toEqual([]);
    });
});

describe('filterFailureLines', () => {
    it('names the row of the file and why the filter failed there', () => {
        expect(filterFailureLines(entry({ filterErrors: 1, filterFailures: [{ row: 7, reason: 'range() makes at most 10000 items' }] }), t))
            .toEqual(['Row 7, the filter failed: range() makes at most 10000 items']);
        expect(filterFailureLines(entry({ filtered: 3 }), t)).toEqual([]);
    });
});
