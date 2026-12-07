// How long the import log keeps being read after an "Import again" that went on in the background.
import { describe, expect, it } from 'vitest';
import { stillWatching } from './mailFileImportLog';
import type { MailFileImportEntry } from './mailFileImportLog';

const entry = (id: string, outcome: MailFileImportEntry['outcome']): MailFileImportEntry => ({ id, file: 'list.xlsx', outcome, rows: 0, code: null, message: null, at: null });

describe('stillWatching', () => {
    const watch = { afterId: 7, until: 10_000 };

    it('waits until an entry newer than the press has its outcome', () => {
        expect(stillWatching(watch, [entry('7', 'skipped')], 1000)).toBe(true);
        expect(stillWatching(watch, [entry('8', 'importing'), entry('7', 'skipped')], 1000)).toBe(true);
        expect(stillWatching(watch, [entry('8', 'imported'), entry('7', 'skipped')], 1000)).toBe(false);
        expect(stillWatching(watch, [entry('8', 'skipped'), entry('7', 'skipped')], 1000)).toBe(false);
    });

    it('stops at its deadline, and does nothing without a watch', () => {
        expect(stillWatching(watch, [entry('7', 'skipped')], 10_001)).toBe(false);
        expect(stillWatching(null, [entry('7', 'skipped')], 1000)).toBe(false);
    });
});
