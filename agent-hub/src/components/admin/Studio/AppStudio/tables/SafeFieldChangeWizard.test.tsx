import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RefusedError } from '@/api/mutate';
import toast from '@/components/shared/Toast';
import { inCodeEditor, overviewOf, serveCode, stopServing } from '../code/codeEditor.testkit';
import { fieldChangeApi } from './fieldChangeApi';
import { momentText } from './fieldChangeText';
import type { FieldChangeProposal, FieldChangeRow, RestorePoint } from './fieldChangeApi';
import { asBuilder } from '../collab/buildRights.testkit';
import FieldChangesSection from './FieldChangesSection';
import SafeFieldChangeWizard from './SafeFieldChangeWizard';
import type { ModelTable } from './tablesManagerModel';

/**
 * The safe change of a field the live version reads: the wizard proposes the steps with their
 * counts before anything is written and starts the route on the owner's word; a change in place is
 * offered outside `block` and then says it is live at once; the table panel restores a removed
 * field. The removed tables and the save dialogs have their own tests next to them.
 */

const TABLE: ModelTable = { id: 'tbl_o', key: 'orders', name: 'Orders', fields: [
    { id: 'fld_a', key: 'amount', name: 'Amount', type: 'text' },
    { id: 'fld_s', key: 'status', name: 'Status', type: 'text' },
] };
const PROPOSAL: FieldChangeProposal = {
    tableId: 'tbl_o', table: 'orders', field: 'amount', newField: { key: 'amount_new', type: 'number' },
    counts: { rows: 1200, values: 1180, wontFit: 3, places: 4 }, liveReads: true, busy: false, open: null,
    steps: [{ key: 'add', text: 'Add "amount_new".' }, { key: 'fill', text: 'A job fills it.' }],
};
const IN_PLACE = /Live as soon as you save: the live app gets this change at once/;
const n = (kind: string, count: number) => ({ key: `studio_tests.fc_n_${kind}_${count === 1 ? 'one' : 'many'}`, values: { n: count } });
/** The proposal as the server words it: keys with values, fields and places by their names. */
const WORDED: FieldChangeProposal = {
    ...PROPOSAL, fieldName: 'Amount', newField: { key: 'amount_new', type: 'number', name: 'Amount (new)' },
    counts: { rows: 1200, values: 1, fit: 0, wontFit: 1, places: 1 },
    summary: { key: 'studio_tests.fc_summary', values: { rows: n('rows', 1200), withValue: n('with_value', 1), fit: n('fit', 0), misfit: n('misfit', 1), places: n('places', 1) } },
    steps: [{ key: 'add', text: 'English', msg: { key: 'studio_tests.fc_step_add', values: { newField: '“Amount (new)”', type: { key: 'studio_apps_tables.designer.type_number' }, field: '“Amount”' } } }],
    places: [{ kind: 'code', id: 'Timeline', name: { key: 'studio_tests.fc_place_code', values: { name: 'Timeline', screen: 'Orders' } }, moves: false, why: { key: 'studio_tests.fc_why_code', values: { field: 'amount' } } }],
};
const POINT: RestorePoint = { id: 'rp_1', kind: 'fields', tableId: 'tbl_o', table: 'orders', tableName: 'Orders', erase: null, rows: 7, createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T00:00:00Z', fields: [] };
const ROW: FieldChangeRow = { id: 'fc_1', tableId: 'tbl_o', fromFieldId: 'fld_a', toFieldId: 'fld_s', change: { type: 'number' }, step: 'filling', jobId: 'job_1', createdAt: '', switchedAt: '' };

function withQueries(node: ReactNode) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

afterEach(() => vi.restoreAllMocks());

describe('SafeFieldChangeWizard', () => {
    it('says why the steps cannot be shown while the field is already as chosen', async () => {
        render(<SafeFieldChangeWizard appId="app_1" table={TABLE} fieldId="fld_a" policy="block" onStarted={() => {}} onClose={() => {}} onInPlace={() => {}} />);
        expect((screen.getByRole('button', { name: 'Show the steps' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByText(/The field is like this already: pick another type or another rule/)).toBeTruthy();
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'New type' }), 'number');
        expect(screen.queryByText(/The field is like this already/)).toBeNull();
    });

    it('shows the steps with their counts first, and starts the route only when asked', async () => {
        const preview = vi.spyOn(fieldChangeApi, 'preview').mockResolvedValue({ proposal: PROPOSAL });
        const start = vi.spyOn(fieldChangeApi, 'start').mockResolvedValue({ change: { id: 'fc_1' } as never, jobId: 'job_1' });
        const onStarted = vi.fn();
        render(<SafeFieldChangeWizard appId="app_1" table={TABLE} fieldId="fld_a" policy="block" onStarted={onStarted} onClose={() => {}} onInPlace={() => {}} />);
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'New type' }), 'number');
        await userEvent.click(screen.getByRole('button', { name: 'Show the steps' }));
        // The preview names the new field as the start does, in the person's language.
        expect(preview).toHaveBeenCalledWith('app_1', 'tbl_o', 'fld_a', { type: 'number', name: 'Amount (new)' });
        expect(await screen.findByText(/1200 rows, 1180 with a value, 3 that do not fit the new type, 4 places/)).toBeTruthy();
        expect(start).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Change it in place instead' }), 'no change in place under block').toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Start the change' }));
        await waitFor(() => expect(onStarted).toHaveBeenCalled());
        expect(start).toHaveBeenCalledWith('app_1', 'tbl_o', 'fld_a', { type: 'number', name: 'Amount (new)' });
    });

    it('speaks the person\'s words: types, counts, steps and the places that read the field; the new field gets a name', async () => {
        vi.spyOn(fieldChangeApi, 'preview').mockResolvedValue({ proposal: WORDED });
        const start = vi.spyOn(fieldChangeApi, 'start').mockResolvedValue({ change: { id: 'fc_1' } as never, jobId: 'job_1' });
        const said = vi.spyOn(toast, 'success');
        render(<SafeFieldChangeWizard appId="app_1" table={TABLE} fieldId="fld_a" toType="number" policy="block" onStarted={() => {}} onClose={() => {}} />);
        expect(screen.getByRole('option', { name: 'Yes / no' })).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Show the steps' }));
        expect(await screen.findByText('1200 rows, 1 with a value. Of those, 0 fit the new type and 1 does not fit and stays empty. The field is read in 1 place in the app.')).toBeTruthy();
        expect(screen.getByText(/A new field “Amount \(new\)” \(Number\) comes next to “Amount”/)).toBeTruthy();
        expect(screen.getByText(/the code component “Timeline” on Orders: Its code reads the field by its column name “amount”/)).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Start the change' }));
        await waitFor(() => expect(start).toHaveBeenCalledWith('app_1', 'tbl_o', 'fld_a', { type: 'number', name: 'Amount (new)' }));
        expect(said).toHaveBeenCalledWith(expect.stringContaining('a job fills “Amount (new)”'));
    });

    it('outside block the owner may change in place, and is told it is live at once', async () => {
        vi.spyOn(fieldChangeApi, 'preview').mockResolvedValue({ proposal: PROPOSAL });
        const onInPlace = vi.fn();
        render(<SafeFieldChangeWizard appId="app_1" table={TABLE} fieldId="fld_a" policy="warn" onStarted={() => {}} onClose={() => {}} onInPlace={onInPlace} />);
        await userEvent.click(screen.getByRole('checkbox', { name: 'Required' }));
        await userEvent.click(screen.getByRole('button', { name: 'Show the steps' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Change it in place instead' }));
        expect(screen.getByText(IN_PLACE)).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Change in place' }));
        expect(onInPlace).toHaveBeenCalledWith('tbl_o', 'fld_a', { required: true });
    });
});

describe('FieldChangesSection', () => {
    it('lists a removed field a restore point holds and puts it back', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [{
            id: 'rp_1', kind: 'fields', tableId: 'tbl_o', table: 'orders', tableName: 'Orders', erase: null, rows: 7, createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T00:00:00Z',
            fields: [{ id: 'fld_n', key: 'note', name: 'Note', type: 'text' }],
        }] });
        const restore = vi.spyOn(fieldChangeApi, 'restoreField').mockResolvedValue({ success: true, version: 4, restored: 7 });
        const onModelChanged = vi.fn();
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={onModelChanged} />));
        expect(await screen.findByText('Note: 7 values kept until 31 Dec 2026')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Restore removed field' }));
        await waitFor(() => expect(onModelChanged).toHaveBeenCalled());
        expect(restore).toHaveBeenCalledWith('app_1', 'tbl_o', 'fld_n', 'rp_1');
    });

    it('in a live app asks the acknowledgements the check wants, then puts the field back with them', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [{ ...POINT, fields: [{ id: 'fld_n', key: 'note', name: 'Note', type: 'text' }] }] });
        const ack = 'field_wider:member:orders.note';
        const goLive = { lines: [{ key: ack, code: 'field_wider', need: 'ack', text: 'Member may read “Note” again.' }], missingAcks: [ack] };
        const refused = new RefusedError('Needs your acknowledgement.', { status: 409, body: { code: 'golive.needs_ack', error: 'Needs your acknowledgement.', goLive } });
        const restore = vi.spyOn(fieldChangeApi, 'restoreField').mockRejectedValueOnce(refused).mockResolvedValueOnce({ success: true, version: 5, restored: 7 });
        const onModelChanged = vi.fn();
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={onModelChanged} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Restore removed field' }));
        expect((await screen.findByTestId('golive-save')).textContent).toContain('Member may read “Note” again.');
        expect(onModelChanged).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('checkbox'));
        await userEvent.click(screen.getAllByRole('button', { name: 'Restore removed field' }).at(-1) as HTMLElement);
        await waitFor(() => expect(onModelChanged).toHaveBeenCalled());
        expect(restore).toHaveBeenLastCalledWith('app_1', 'tbl_o', 'fld_n', 'rp_1', { goLiveAcks: [ack], removedNameReasons: [] });
    });

    it('values a type change cleared come back with the old type, and the panel says so', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [{ ...POINT, fields: [{ id: 'fld_a', key: 'amount', name: 'Amount', type: 'text', clearedTo: 'number' }] }] });
        vi.spyOn(fieldChangeApi, 'restoreField').mockResolvedValue({ success: true, version: 4, restored: 7 });
        const said = vi.spyOn(toast, 'success');
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        expect(await screen.findByText('Amount: 7 values that did not fit Number are kept until 31 Dec 2026')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Put the values back' }));
        await waitFor(() => expect(said).toHaveBeenCalledWith('Amount is Text again, and 7 values are back.'));
    });

    it('says in one line where a change stands, and holds the next step until it may be taken', async () => {
        const later = new Date(Date.now() + 3600_000);
        const list = vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{ ...ROW, status: { fill: 'running' } }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        const { unmount } = render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        expect(await screen.findByText('A job is filling “Status” from “Amount”. This panel updates by itself.')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Switch the draft' }) as HTMLButtonElement).disabled).toBe(true);
        unmount();
        list.mockResolvedValue({ changes: [{ ...ROW, step: 'switched', status: { waits: { kind: 'watch', msg: { key: 'studio_tests.fc_wait_watch' }, text: '', until: later.toISOString() }, moved: [] } }] });
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        // The time alone today; the day and the time when the hour ahead is past midnight.
        const time = momentText(later.toISOString(), 'en');
        expect(await screen.findByText(`Waiting for the watch of the publication, until about ${time}.`)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Finish' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('a refusal is said in the person\'s words', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{ ...ROW, status: { fill: 'filled' } }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        vi.spyOn(fieldChangeApi, 'switchTo').mockRejectedValue(Object.assign(new Error('English'), { body: { msg: { key: 'studio_tests.fc_err_not_filled', values: { newField: '“Status”' } } } }));
        const failed = vi.spyOn(toast, 'error');
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Switch the draft' }));
        await waitFor(() => expect(failed).toHaveBeenCalledWith('“Status” is not filled yet: wait until its job is done.'));
    });

    it('an open change offers its next step', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{
            ...ROW, step: 'switched', status: { waits: null },
        }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        const finish = vi.spyOn(fieldChangeApi, 'finish').mockResolvedValue({ change: {} as never });
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        await userEvent.click(await screen.findByRole('button', { name: 'Finish' }));
        await waitFor(() => expect(finish).toHaveBeenCalledWith('app_1', 'fc_1', []));
    });

    it('a code component the switch could not move holds the finish until the owner says they changed it', async () => {
        const code = WORDED.places![0];
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{
            ...ROW, step: 'switched', status: { waits: { kind: 'places', msg: { key: 'studio_tests.fc_wait_places', values: { places: 'Timeline' } }, text: '', places: [code] } },
        }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        const finish = vi.spyOn(fieldChangeApi, 'finish').mockResolvedValue({ change: {} as never });
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        const button = await screen.findByRole('button', { name: 'Finish' }) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        await userEvent.click(screen.getByRole('checkbox', { name: 'I changed this' }));
        expect(button.disabled).toBe(false);
        await userEvent.click(button);
        await waitFor(() => expect(finish).toHaveBeenCalledWith('app_1', 'fc_1', ['code:Timeline']));
    });

    it('cleared values sit under their own heading, one value is said as one, and a point without an end says until when', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [
            { ...POINT, id: 'rp_2', rows: 1, expiresAt: null, fields: [{ id: 'fld_a', key: 'amount', name: 'Amount', type: 'text', clearedTo: 'integer' }] },
            { ...POINT, id: 'rp_3', rows: 1, fields: [{ id: 'fld_n', key: 'note', name: 'Note', type: 'text' }] },
        ] });
        const restore = vi.spyOn(fieldChangeApi, 'restoreField').mockResolvedValue({ success: true, version: 4, restored: 1 });
        const said = vi.spyOn(toast, 'success');
        render(withQueries(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        expect(await screen.findByText('Cleared values')).toBeTruthy();
        expect(screen.getByText('Removed fields')).toBeTruthy();
        expect(screen.getByText('Amount: 1 value that did not fit Whole number is kept until the app is removed')).toBeTruthy();
        expect(screen.getByText('Note: 1 value kept until 31 Dec 2026')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Put the values back' }));
        await waitFor(() => expect(said).toHaveBeenCalledWith('Amount is Text again, and 1 value is back.'));
        expect(restore).toHaveBeenCalledWith('app_1', 'tbl_o', 'fld_a', 'rp_2');
    });

    it('a builder reads where a change stands and what a restore point holds, with no step, restore or safe change to press', async () => {
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{ ...ROW, status: { fill: 'filled' } }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [{ ...POINT, fields: [{ id: 'fld_n', key: 'note', name: 'Note', type: 'text' }] }] });
        render(withQueries(asBuilder(<FieldChangesSection appId="app_1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />)));
        expect(await screen.findByText('Note: 7 values kept until 31 Dec 2026')).toBeTruthy();
        expect(screen.getAllByTestId('field-change-row')).toHaveLength(1);
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByRole('note')).toHaveTextContent('The owner of the app changes a field safely, takes the steps of such a change and puts removed values back.');
    });
});

describe('SafeFieldChangeWizard with unsaved changes', () => {
    it('asks to save them first instead of starting a change that would drop them', async () => {
        vi.spyOn(fieldChangeApi, 'preview').mockResolvedValue({ proposal: PROPOSAL });
        const start = vi.spyOn(fieldChangeApi, 'start');
        render(<SafeFieldChangeWizard appId="app_1" table={TABLE} fieldId="fld_a" toType="number" policy="block" dirty onStarted={() => {}} onClose={() => {}} />);
        await userEvent.click(screen.getByRole('button', { name: 'Show the steps' }));
        expect(await screen.findByText(/Save your changes first: starting the change loads the data model again/)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Start the change' }) as HTMLButtonElement).disabled).toBe(true);
        expect(start).not.toHaveBeenCalled();
    });
});

describe('the safe change and a code build for an older data model', () => {
    const STALE = 'The data model or the components changed since the code was built. Build the code again before you publish.';
    afterEach(stopServing);

    it('the wizard says the code must be built again, with the button, before the change leads to a publication', async () => {
        serveCode(() => ({ body: {} }), () => overviewOf({ status: 'ok' }, { stale: true, current: null }));
        render(inCodeEditor(<SafeFieldChangeWizard appId="app_code1" table={TABLE} fieldId="fld_a" policy="block" onStarted={() => {}} onClose={() => {}} />));
        expect(await screen.findByText(STALE)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Build code again' })).toBeInTheDocument();
    });

    it('a change on its way says it under the table too', async () => {
        serveCode(() => ({ body: {} }), () => overviewOf({ status: 'ok' }, { stale: true, current: null }));
        vi.spyOn(fieldChangeApi, 'list').mockResolvedValue({ changes: [{ ...ROW, step: 'switched' }] });
        vi.spyOn(fieldChangeApi, 'restorePoints').mockResolvedValue({ restorePoints: [] });
        render(inCodeEditor(<FieldChangesSection appId="app_code1" table={TABLE} dirty={false} onChangeSafely={() => {}} onModelChanged={() => {}} />));
        expect(await screen.findByText(STALE)).toBeInTheDocument();
    });
});
