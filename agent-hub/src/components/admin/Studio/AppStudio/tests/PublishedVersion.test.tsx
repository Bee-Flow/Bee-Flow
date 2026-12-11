// A publication in the version history: the confirmation that makes it live again names what a
// rollback does not bring back, and shows the sentence of a refusal; the line under a publication
// says when it was checked and whether on another data model.

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { PublishedMeta, RepublishConfirm, checkedWhen } from './PublishedVersion';
import type { RepublishApi } from './goLiveApi';

const answer = { ok: true, publishedVersion: 3, snapshotId: 'v3', report: { verdict: 'passed', label: null }, smoke: { tests: 2 } };

it('names what does not come back, and makes the version live on confirm', async () => {
    const api: RepublishApi = { republish: vi.fn(async () => answer) };
    const onDone = vi.fn();
    render(<RepublishConfirm appId="a1" versionId="v3" title="Version 3" onDone={onDone} onCancel={vi.fn()} api={api} />);
    expect(screen.getByText('Make “Version 3” the live version?')).toBeInTheDocument();
    expect(screen.queryByTestId('make-live-model')).toBeNull();
    const lines = within(screen.getByTestId('not-back')).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines).toEqual([
        'Rows written by the newer version stay in the tables.',
        'Mail that was sent stays sent.',
        'Writes to outside services stay done.',
        'Fields added to the data model stay; this version does not use them.',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Make live' }));
    expect(api.republish).toHaveBeenCalledWith('a1', 'v3');
    expect(onDone).toHaveBeenCalledWith(answer);
});

it('shows the sentence of a refusal and stays open', async () => {
    const sentence = 'This version reads a field the data model no longer has: "orders.note".';
    const api: RepublishApi = { republish: vi.fn(async () => { throw new Error(sentence); }) };
    const onDone = vi.fn();
    render(<RepublishConfirm appId="a1" versionId="v2" title="Version 2" onDone={onDone} onCancel={vi.fn()} api={api} />);
    await userEvent.click(screen.getByRole('button', { name: 'Make live' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
    expect(onDone).not.toHaveBeenCalled();
});

it('says a refusal from the sentences the server sends as keys, with the editor words for the buttons', async () => {
    const msgs = [
        { key: 'studio_golive.rollback_missing_one', values: { fields: [{ key: 'studio_golive.rollback_quoted', values: { name: 'Orders' } }] } },
        { key: 'studio_golive.rollback_held_table_one', values: {
            tables: [{ key: 'studio_golive.rollback_quoted', values: { name: 'Orders' } }],
            button: { key: 'studio_golive.removed_table_restore' }, place: { key: 'studio_golive.removed_tables_title' },
        } },
    ];
    const refusal = new ApiError('server English', { status: 409, body: { error: 'server English', code: 'golive.model_mismatch', details: { missingFields: [], msgs } } });
    const api: RepublishApi = { republish: vi.fn(async () => { throw refusal; }) };
    render(<RepublishConfirm appId="a1" versionId="v2" title="Version 2" onDone={vi.fn()} onCancel={vi.fn()} api={api} />);
    await userEvent.click(screen.getByRole('button', { name: 'Make live' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This version reads a field the data model no longer has: “Orders”. The table “Orders” was removed');
    expect(alert).toHaveTextContent('put it back with “Restore removed table” under “Removed tables” in the tables panel.');
    expect(alert).not.toHaveTextContent('server English');
});

it('a version that gives more access asks the check\'s lines first, and makes it live with them acknowledged', async () => {
    const goLive = { lines: [{ key: 'screen_public:scr_orders', code: 'screen_public', need: 'ack', text: 'Public visitors see the screen Orders.' }], missingAcks: ['screen_public:scr_orders'] };
    const refusal = new ApiError('Acknowledge first.', { status: 409, body: { error: 'Acknowledge first.', code: 'golive.needs_ack', goLive } });
    const republish = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce(answer);
    const onDone = vi.fn();
    render(<RepublishConfirm appId="a1" versionId="v2" title="Version 2" onDone={onDone} onCancel={vi.fn()} api={{ republish }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Make live' }));
    const dialog = await screen.findByTestId('golive-save');
    expect(dialog).toHaveTextContent('Public visitors see the screen Orders.');
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('checkbox'));
    const buttons = screen.getAllByRole('button', { name: 'Make live' });
    await userEvent.click(buttons[buttons.length - 1]);
    expect(republish).toHaveBeenLastCalledWith('a1', 'v2', ['screen_public:scr_orders']);
    expect(onDone).toHaveBeenCalledWith(answer);
});

it('labels a check that ran on another data model, marks the live publication, and says the verdict as that of the tests, with the time', () => {
    const checkedAt = '2026-11-02T10:07:00Z';
    const date = checkedWhen(checkedAt);
    // To the minute, so two checks on one day can be told apart.
    expect(date).toContain(new Date(checkedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
    const { rerender } = render(<PublishedMeta info={{ live: false, report: { verdict: 'failed', checkedAt, sameModel: false } }} />);
    expect(screen.getByTestId('published-meta')).toHaveTextContent(`A test failedChecked on ${date}, different model`);
    // A live version whose check had a red test does not read as a failed publication.
    rerender(<PublishedMeta info={{ live: true, report: { verdict: 'failed', checkedAt, sameModel: true } }} />);
    expect(screen.getByTestId('published-meta')).toHaveTextContent(`LiveA test failedChecked on ${date}`);
    rerender(<PublishedMeta info={{ live: true, report: { verdict: 'passed', checkedAt, sameModel: true } }} />);
    expect(screen.getByTestId('published-meta')).toHaveTextContent(`LiveTests passedChecked on ${date}`);
    expect(screen.getByTestId('published-meta')).not.toHaveTextContent('different model');
});
