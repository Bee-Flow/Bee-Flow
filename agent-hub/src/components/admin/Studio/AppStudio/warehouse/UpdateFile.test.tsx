import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/render';
import { fakeApi, SOURCE, VIEW } from './warehouse.testkit';
import UpdateFile from './UpdateFile';

async function open() {
    const api = fakeApi(VIEW());
    const user = userEvent.setup();
    const source = SOURCE({ kind: 'file' });
    renderWithClient(<UpdateFile appId="app-1" api={api} source={source} disabled={false} />);
    await user.click(screen.getByRole('button', { name: 'Update source file' }));
    const upload = (text: string) => user.upload(screen.getByLabelText(/^File \(CSV/), new File([text], 'orders.csv', { type: 'text/csv' }));
    return { api, source, user, upload, save: screen.getByRole('button', { name: 'Use this file' }) };
}

describe('updating a stored file', () => {
    it('reviews a new attachment before changing the mapping and never starts a load', async () => {
        const { api, user, source, upload, save } = await open();
        expect(save).toBeDisabled();
        await upload('ext_id\n1');
        expect(await screen.findByText('Checked 8 rows', { exact: false })).toBeInTheDocument();
        await user.click(save);
        await waitFor(() => expect(api.updateFile).toHaveBeenLastCalledWith('app-1', source.id, {
            action: 'save', fileName: 'orders.csv', format: 'csv', attachmentId: 'att_001', expectedVersion: 3,
        }));
        expect(api.runNow).not.toHaveBeenCalled();
    });

    it('requires acknowledgement of duplicate keys and discards a previous review for an invalid replacement', async () => {
        const { api, user, upload, save } = await open();
        api.updateFile.mockResolvedValueOnce({ saved: false, compatible: true, read: 8, accepted: 8, rejected: 0, version: 3,
            duplicates: 2, extra: 0, missing: [], keys: ['ext_id'], reconciles: false, more: true });
        await upload('ext_id\n1\n1');
        const consent = await screen.findByRole('checkbox');
        expect(save).toBeDisabled();
        await user.click(consent);
        expect(save).toBeEnabled();
        await upload('');
        expect(await screen.findByRole('alert')).toHaveTextContent('non-empty');
        expect(save).toBeDisabled();
        expect(api.updateFile).toHaveBeenCalledTimes(1);
    });
});
