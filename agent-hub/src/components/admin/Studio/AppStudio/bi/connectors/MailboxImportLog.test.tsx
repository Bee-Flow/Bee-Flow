// The mailbox import log ("Imported files"): a read that fails while the list is shown keeps the
// list (the screen polls it during a long import), a list that never loaded says so (network seam).
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import MailboxImportLog from './MailboxImportLog';

afterEach(() => { vi.unstubAllGlobals(); });

const IMPORTING = { id: '7', file: 'list.csv', outcome: 'importing', rows: 120000, code: null, message: null, at: null, counts: { total: 275000 } };

describe('MailboxImportLog', () => {
    it('keeps the list when a later read fails, and says nothing alarming', async () => {
        let reads = 0;
        stubRecordingFetch((call) => {
            if (!call.url.includes('/import-log')) return jsonResponse({});
            reads += 1;
            return reads === 1 ? jsonResponse({ ok: true, entries: [IMPORTING] }) : jsonResponse({ error: 'Too many requests' }, 429);
        });
        const client = testQueryClient();
        render(withQueryClient(<MailboxImportLog appId="app1" connectorId="conn1" />, client));
        expect(await screen.findByText('list.csv')).toBeTruthy();
        await act(async () => { await client.refetchQueries(); });
        expect(reads).toBeGreaterThan(1);
        expect(screen.getByText('list.csv')).toBeTruthy();
        expect(screen.queryByText('The list could not be loaded.')).toBeNull();
    });

    it('a list that never loaded says so', async () => {
        stubRecordingFetch(() => jsonResponse({ error: 'Server error' }, 500));
        render(withQueryClient(<MailboxImportLog appId="app1" connectorId="conn1" />));
        expect(await screen.findByText('The list could not be loaded.')).toBeTruthy();
    });

    it('an imported file whose rules failed on rows shows which rows, fields and why', async () => {
        const done = { ...IMPORTING, outcome: 'imported', rows: 3, counts: { total: 3, inserted: 3, updated: 0, unchanged: 0, deriveErrors: 5, deriveFailures: [{ row: 2, rule: 'dr_size0001', field: 'size', reason: 'the value is not a number' }] } };
        stubRecordingFetch(() => jsonResponse({ ok: true, entries: [done] }));
        render(withQueryClient(<MailboxImportLog appId="app1" connectorId="conn1" />));
        expect(await screen.findByText('Show which rows')).toBeTruthy();
        expect(screen.getByText('Row 2, size: the value is not a number')).toBeTruthy();
        expect(screen.getByText('and 4 more')).toBeTruthy();
    });
});
