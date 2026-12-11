import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RefusedError } from '@/api/mutate';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { fieldChangeApi } from './fieldChangeApi';
import type { RestorePoint } from './fieldChangeApi';
import RemovedTablesSection from './RemovedTablesSection';
import { asBuilder } from '../collab/buildRights.testkit';
import { goLiveApi } from '../tests/goLiveApi';

/**
 * The removed tables under the table list: put one back, or erase a person from it, each after a
 * confirmation that says what happens; a table removed by a save shows at once.
 */

const REMOVED_TABLE: RestorePoint = {
    id: 'rp_t', kind: 'table', tableId: 'tbl_p', table: 'people_raw', tableName: 'Imported people', erase: 'subject', rows: 40,
    fields: [], createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T00:00:00Z',
};

afterEach(() => vi.restoreAllMocks());

describe('RemovedTablesSection', () => {
    it('is not offered to someone other than the owner: the server refuses them anyway', async () => {
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        render(withQueryClient(asBuilder(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} />)));
        expect(await screen.findByText('Imported people: 40 rows kept until 31 Dec 2026')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Restore removed table' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Erase a person' })).toBeNull();
    });

    it('under the strict policy asks a second person about the restore, named by the model it would save', async () => {
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        const model = { tables: [{ id: 'tbl_p' }] };
        const line = { key: 'table_wider:member:people_raw.read', code: 'table_wider', need: 'ack' as const, text: 'Wider access to “Imported people”.' };
        const goLive = { lines: [line], missingAcks: [line.key], model };
        vi.spyOn(fieldChangeApi, 'restoreTable').mockRejectedValue(new RefusedError('A second person must acknowledge.', {
            status: 409, body: { code: 'golive.needs_second_person', error: 'A second person must acknowledge.', goLive },
        }));
        const ask = vi.spyOn(goLiveApi, 'askSecondPerson').mockResolvedValue({ ok: true });
        render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Restore removed table' }));
        await userEvent.click(screen.getByRole('button', { name: 'Put it back' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Ask a second person' }));
        await waitFor(() => expect(ask).toHaveBeenCalledWith('app_1', [line.key], model));
        expect(screen.getByRole('button', { name: 'Do not restore' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Back to editing' })).toBeNull();
    });

    it('a removed table comes back only after the confirmation that says what happens', async () => {
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        const restore = vi.spyOn(fieldChangeApi, 'restoreTable').mockResolvedValue({ success: true, version: 5, restored: 40 });
        const onModelChanged = vi.fn();
        render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={onModelChanged} />));
        expect(await screen.findByText('Imported people: 40 rows kept until 31 Dec 2026')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Restore removed table' }));
        expect(screen.getByText(/comes back in the data model with its fields and the 40 rows/)).toBeTruthy();
        expect(restore).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Put it back' }));
        await waitFor(() => expect(onModelChanged).toHaveBeenCalled());
        expect(restore).toHaveBeenCalledWith('app_1', 'tbl_p');
    });

    it('a table of a live app asks the acknowledgements a save asks, and comes back with them', async () => {
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        const line = { key: 'table_wider:member:people_raw.read', code: 'table_wider', need: 'ack' as const, text: 'Wider access: Member may read all rows of the table “Imported people” (was no rows).', msg: { key: 'studio_golive.table_wider', values: { role: 'Member', verb: 'read', rows: 'all rows', table: 'Imported people', was: 'no rows' } } };
        const refused = new RefusedError('Changes that need your acknowledgement before this data model change is saved: 1.', {
            status: 409,
            body: { code: 'golive.needs_ack', error: 'Changes that need your acknowledgement before this data model change is saved: 1.', goLive: { lines: [line], missingAcks: [line.key], sentenceMsg: { key: 'studio_golive.sentence_needs_ack_save', values: { n: 1 } } } },
        });
        const restore = vi.spyOn(fieldChangeApi, 'restoreTable').mockRejectedValueOnce(refused).mockResolvedValueOnce({ success: true, version: 6, restored: 40 });
        const onModelChanged = vi.fn();
        render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={onModelChanged} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Restore removed table' }));
        await userEvent.click(screen.getByRole('button', { name: 'Put it back' }));
        // The save dialog: the line to acknowledge, and nothing restored yet.
        const dialog = await screen.findByTestId('golive-save');
        expect(dialog.textContent).toContain('Imported people');
        expect(onModelChanged).not.toHaveBeenCalled();
        const go = screen.getAllByRole('button', { name: 'Put it back' }).at(-1) as HTMLElement;
        expect((go as HTMLButtonElement).disabled).toBe(true);
        await userEvent.click(screen.getByRole('checkbox'));
        await userEvent.click(go);
        await waitFor(() => expect(onModelChanged).toHaveBeenCalled());
        expect(restore).toHaveBeenLastCalledWith('app_1', 'tbl_p', { goLiveAcks: [line.key], removedNameReasons: [] });
    });

    it('a person is erased from a removed table after a confirmation that it cannot be undone', async () => {
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        const erase = vi.spyOn(fieldChangeApi, 'eraseFromRemoved').mockResolvedValue({ keys: 1, rows: 2, rejects: 0 });
        render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Erase a person' }));
        await userEvent.type(screen.getByRole('textbox', { name: 'Value that identifies the person' }), 'ann@example.test');
        await userEvent.click(screen.getByRole('button', { name: 'Erase' }));
        expect(screen.getByText(/This cannot be undone/)).toBeTruthy();
        expect(erase).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Erase for good' }));
        await waitFor(() => expect(erase).toHaveBeenCalledWith('app_1', 'tbl_p', { subject: 'ann@example.test' }));
    });

    it('a person is erased from a removed app table by a value of the field the owner picks', async () => {
        const appTable: RestorePoint = { ...REMOVED_TABLE, tableId: 'tbl_c', tableName: 'Contacts', erase: 'fields', personFields: [{ key: 'name', name: 'Name' }, { key: 'email', name: 'E-mail' }] };
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [appTable] });
        const erase = vi.spyOn(fieldChangeApi, 'eraseFromRemoved').mockResolvedValue({ keys: 0, rows: 1, rejects: 0 });
        render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Erase a person' }));
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Field that holds the value' }), 'email');
        await userEvent.type(screen.getByRole('textbox', { name: 'Value that identifies the person' }), 'ann@example.test');
        await userEvent.click(screen.getByRole('button', { name: 'Erase' }));
        await userEvent.click(screen.getByRole('button', { name: 'Erase for good' }));
        await waitFor(() => expect(erase).toHaveBeenCalledWith('app_1', 'tbl_c', { subject: 'ann@example.test', fields: ['email'] }));
    });

    it('a table a save removed just now shows at once, without opening the panel again', async () => {
        const points = vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        const client = testQueryClient();
        client.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } });
        const { rerender } = render(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} savedTableIds={['tbl_o', 'tbl_p']} />, client));
        await waitFor(() => expect(points).toHaveBeenCalledTimes(1));
        points.mockResolvedValue({ restorePoints: [REMOVED_TABLE] });
        rerender(withQueryClient(<RemovedTablesSection appId="app_1" dirty={false} onModelChanged={() => {}} savedTableIds={['tbl_o']} />, client));
        expect(await screen.findByText('Imported people: 40 rows kept until 31 Dec 2026')).toBeTruthy();
    });
});
