// The words of an imported file's counts (mailboxImportLogText.ts): the times a derive rule could
// not fill its field show after the rows, and only when there were any.

import { describe, expect, it } from 'vitest';
import { countsText } from './mailboxImportLogText';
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

    it('says nothing about rules when none failed', () => {
        expect(countsText(entry({ total: 10, inserted: 10, updated: 0, unchanged: 0, deriveErrors: 0 }), t)).not.toContain('rule');
    });
});
