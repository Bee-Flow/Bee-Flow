import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ErasurePreview, ErasureReceipt, PrivacyApi, PrivacyOverview, ViewAsAnswer } from '@/api/studioWarehousePrivacy';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { LIST, modelApi, TABLE } from '../../warehouse/models/modelTables.testkit';
import AccessPrivacyView from './AccessPrivacyView';
import { receiptText } from './privacyWords';

/**
 * Access and privacy: the grid shows the access the server reports in words and opens each cell where
 * that access is saved today (Row rules for an app table, the confirmed model access form for a model
 * table); View as shows the server's counts for a role or a person; the register lists why a column is
 * personal and saves a decision; an erasure request shows what would be found, erases after a
 * confirmation and gives a receipt that does not hold the person's value.
 */

const SUBJECT = 'anna@example.test';

const OVERVIEW = (): PrivacyOverview => ({
    grid: {
        roles: [{ key: 'staff', name: 'Staff' }],
        tables: [
            { tableId: 'tbl_app001', name: 'Orders', kind: 'app', cells: { staff: { reads: 'all', rule: false, ruleText: null, hidden: [] } } },
            { tableId: 'tbl_mod001', name: 'Contacts', kind: 'model', cells: { staff: { reads: 'all', rule: true, ruleText: 'record.email == viewer.email', hidden: ['email'] } } },
            { tableId: 'tbl_raw001', name: 'Contacts (raw)', kind: 'raw', cells: { staff: { reads: 'none', rule: false, ruleText: null, hidden: [] } } },
        ],
    },
    columns: [
        { tableId: 'tbl_raw001', table: 'Contacts (raw)', tableKind: 'raw', column: 'email', name: 'E-mail', kind: 'email', origin: 'marked', from: [], seenBy: [], travelsTo: ['Contacts'], retention: 'with_source' },
        { tableId: 'tbl_mod001', table: 'Contacts', tableKind: 'model', column: 'email', name: 'E-mail', kind: 'email', origin: 'inherited', from: [{ table: 'Contacts (raw)', column: 'E-mail' }], seenBy: ['staff'], travelsTo: [], retention: 'until_refresh' },
        { tableId: 'tbl_raw001', table: 'Contacts (raw)', tableKind: 'raw', column: 'phone', name: 'Phone', kind: 'phone', origin: 'name', from: [], seenBy: [], travelsTo: [], retention: 'with_source' },
    ],
    tables: [{ tableId: 'tbl_raw001', name: 'Contacts (raw)', kind: 'raw', sourceId: 'conn_1', notPersonal: [], decidable: true }],
});

const VIEW_AS: ViewAsAnswer = {
    role: 'staff', member: true,
    tables: [
        { tableId: 'tbl_app001', name: 'Orders', kind: 'app', readable: true, rows: 3, total: 3, hidden: [], personal: false, note: null },
        { tableId: 'tbl_mod001', name: 'Contacts', kind: 'model', readable: true, rows: 1, total: 6, hidden: ['email'], personal: true, note: null },
        { tableId: 'tbl_raw001', name: 'Contacts (raw)', kind: 'raw', readable: false, rows: null, total: null, hidden: [], personal: false, note: null },
    ],
};

const PREVIEW: ErasurePreview = {
    rows: 2,
    tables: [{ tableId: 'tbl_raw001', name: 'Contacts (raw)', rows: 2, columns: ['E-mail', 'Phone'], models: [
        { tableId: 'tbl_mod001', name: 'Contacts', rows: 2, emptied: false, lost: false },
        { tableId: 'tbl_mod002', name: 'Per city', rows: 12, emptied: true, lost: false },
        { tableId: 'tbl_mod003', name: 'Per city per month', rows: 36, emptied: true, lost: true },
    ] }],
    outside: { appTables: [{ tableId: 'tbl_app001', name: 'Orders' }], sources: [{ sourceId: 'conn_1', name: 'CRM' }], unsearchable: [] },
};

const RECEIPT: ErasureReceipt = {
    receiptId: 'rcpt-1', at: '2026-12-12T10:00:00.000Z', rows: 2, rejects: 0,
    tables: [{ tableId: 'tbl_raw001', name: 'Contacts (raw)', rows: 2, rejects: 0, columns: ['E-mail', 'Phone'] }],
    models: [{ tableId: 'tbl_mod001', name: 'Contacts', refilled: true }, { tableId: 'tbl_mod003', name: 'Per city per month', refilled: false }],
    outside: PREVIEW.outside,
};

function fakeApi() {
    return {
        overview: vi.fn(async () => OVERVIEW()),
        viewAs: vi.fn(async () => VIEW_AS),
        scan: vi.fn(async () => ({ tableId: 'tbl_raw001', sampled: 8, proposals: [{ column: 'remark', name: 'Remark', kind: 'name', confidence: 'high' }], unchecked: [] as string[], uncheckedNames: [] as string[] })),
        decide: vi.fn(async () => ({ saved: true })),
        previewErasure: vi.fn(async () => PREVIEW),
        erase: vi.fn(async () => RECEIPT),
    } satisfies PrivacyApi;
}

/** The roles hooks read the members and the directory over the network: one person holds a role. */
function stubPeople() {
    return stubRecordingFetch(({ url }) => {
        if (url.endsWith('/api/studio-apps/app-1/members')) return jsonResponse({ members: [{ userId: 'u-1', roleKey: 'staff' }] });
        if (url.endsWith('/auth/users')) return jsonResponse([{ id: 'u-1', displayName: 'Pieter de Boer' }]);
        if (url.endsWith('/auth/groups')) return jsonResponse([]);
        return jsonResponse({}, 404);
    });
}

function setup() {
    const calls = stubPeople();
    const api = fakeApi();
    const models = modelApi(LIST({ tables: [TABLE()] }));
    const onOpenAppRule = vi.fn();
    renderWithClient(<AccessPrivacyView appId="app-1" appName="Client desk" api={api} modelsApi={models} onOpenAppRule={onOpenAppRule} />);
    return { api, models, onOpenAppRule, calls };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('AccessPrivacyView', () => {
    it('shows each table against each role in words, and opens a cell where that access is saved today', async () => {
        const user = userEvent.setup();
        const { api, models, onOpenAppRule } = setup();
        const grid = await screen.findByTestId('access-grid');
        const row = (id: string) => grid.querySelector(`tr[data-table="${id}"]`) as HTMLElement;
        expect(within(row('tbl_app001')).getByRole('button', { name: 'All rows' })).toBeInTheDocument();
        expect(within(row('tbl_mod001')).getByRole('button', { name: 'Rows where a rule holds · 1 column hidden' })).toHaveAttribute('title', 'record.email == viewer.email');
        expect(within(row('tbl_raw001')).queryByRole('button')).not.toBeInTheDocument();
        expect(within(row('tbl_raw001')).getByText('No access')).toBeInTheDocument();

        await user.click(within(row('tbl_app001')).getByRole('button', { name: 'All rows' }));
        expect(onOpenAppRule).toHaveBeenCalledWith('tbl_app001', 'staff');

        await user.click(within(row('tbl_mod001')).getByRole('button', { name: /Rows where a rule holds/ }));
        const panel = await screen.findByRole('dialog', { name: 'Staff · Contacts' });
        await user.click(within(panel).getByRole('checkbox'));
        await user.click(within(panel).getByRole('button', { name: 'Save who reads it' }));
        await user.click(await screen.findByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(models.setAccess).toHaveBeenCalledWith('app-1', 'tbl_mod001', { roles: ['staff'], rowFilters: {} }));
        await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
    });

    it('View as a person shows the server\'s counts and hidden columns, never a row, with a bar that says whose view it is', async () => {
        const user = userEvent.setup();
        const { api } = setup();
        await screen.findByTestId('access-grid');
        await screen.findByRole('option', { name: 'Pieter de Boer' });
        await user.selectOptions(screen.getByLabelText('View as'), 'user:u-1');
        await user.click(screen.getByRole('button', { name: 'Show' }));
        expect(api.viewAs).toHaveBeenCalledWith('app-1', { userId: 'u-1' });
        expect(await screen.findByTestId('view-as-bar')).toHaveTextContent('You see what Pieter de Boer reads');
        const grid = screen.getByTestId('access-grid');
        expect(within(grid).getByText('1 of 6 rows')).toBeInTheDocument();
        expect(within(grid).getByText('3 of 3 rows')).toBeInTheDocument();
        expect(screen.getByTestId('view-as-hidden')).toHaveTextContent('Contacts: email hidden');
        await user.click(screen.getByRole('button', { name: 'Stop viewing as' }));
        expect(screen.queryByTestId('view-as-bar')).not.toBeInTheDocument();
        expect(within(grid).queryByText('1 of 6 rows')).not.toBeInTheDocument();
    });

    it('lists why each column is personal, who reads it and where it travels, and saves a decision about a column', async () => {
        const user = userEvent.setup();
        const { api } = setup();
        const register = await screen.findByTestId('personal-register');
        const marked = register.querySelector('tr[data-register="tbl_raw001:email"]') as HTMLElement;
        expect(marked).toHaveTextContent('Marked as personal at its source');
        expect(marked).toHaveTextContent('e-mail address');
        expect(marked).toHaveTextContent('Contacts');
        const inherited = register.querySelector('tr[data-register="tbl_mod001:email"]') as HTMLElement;
        expect(inherited).toHaveTextContent('Made from Contacts (raw) · E-mail');
        expect(inherited).toHaveTextContent('You, Staff');
        expect(within(inherited).queryByRole('button')).not.toBeInTheDocument();
        expect(screen.getByTestId('register-not-known')).toHaveTextContent('Who marked a column and when');

        await user.click(within(marked).getByRole('button', { name: 'Not personal' }));
        await waitFor(() => expect(api.decide).toHaveBeenCalledWith('app-1', { tableId: 'tbl_raw001', column: 'email', decision: 'not_personal' }));
        // A column recognised by its name alone can be corrected too: a name can be wrong.
        const named = register.querySelector('tr[data-register="tbl_raw001:phone"]') as HTMLElement;
        await user.click(within(named).getByRole('button', { name: 'Not personal' }));
        await waitFor(() => expect(api.decide).toHaveBeenCalledWith('app-1', { tableId: 'tbl_raw001', column: 'phone', decision: 'not_personal' }));

        await user.click(screen.getByRole('button', { name: 'Look for personal data' }));
        const proposal = await screen.findByText('Remark looks like name');
        await user.click(within(proposal.parentElement as HTMLElement).getByRole('button', { name: 'Personal' }));
        await waitFor(() => expect(api.decide).toHaveBeenLastCalledWith('app-1', { tableId: 'tbl_raw001', column: 'remark', decision: 'personal' }));
        await waitFor(() => expect(screen.queryByText('Remark looks like name')).not.toBeInTheDocument());
    });

    it('a scan the guard could not run says which columns it only checked by pattern, never "nothing found"', async () => {
        const user = userEvent.setup();
        const { api } = setup();
        api.scan.mockResolvedValueOnce({ tableId: 'tbl_raw001', sampled: 1, proposals: [], unchecked: ['remark'], uncheckedNames: ['Remark'] });
        await screen.findByTestId('personal-register');
        await user.click(screen.getByRole('button', { name: 'Look for personal data' }));
        expect(await screen.findByTestId('scan-unchecked')).toHaveTextContent('only checked for e-mail addresses, IBANs and phone numbers: Remark');
        expect(screen.getByText('1 row looked at')).toBeInTheDocument();
        expect(screen.queryByText('No other column looks personal in these rows.')).not.toBeInTheDocument();
    });

    it('an erasure request shows what would be found, erases after a confirmation and gives a receipt without the value', async () => {
        const user = userEvent.setup();
        const { api } = setup();
        await screen.findByTestId('access-grid');
        await user.type(screen.getByLabelText('Value that identifies the person'), SUBJECT);
        await user.click(screen.getByRole('button', { name: 'Find' }));
        expect(api.previewErasure).toHaveBeenCalledWith('app-1', SUBJECT);
        const found = await screen.findByTestId('erasure-found');
        expect(found).toHaveTextContent('Contacts (raw): 2 rows removed');
        expect(found).toHaveTextContent('Contacts: 2 rows removed');
        expect(found).toHaveTextContent('searched in E-mail, Phone');
        expect(found).toHaveTextContent('Per city: its 12 rows are emptied, then filled again without the person');
        expect(found).toHaveTextContent('Per city per month: its 36 rows are emptied; a refresh takes only the picture of this period again, so the past periods are lost');
        expect(screen.getByTestId('erasure-outside')).toHaveTextContent('Orders: a table of the app itself');
        expect(api.erase).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Erase and write the receipt' }));
        await user.click(await screen.findByRole('button', { name: 'Erase' }));
        await waitFor(() => expect(api.erase).toHaveBeenCalledWith('app-1', SUBJECT));
        const receipt = await screen.findByTestId('erasure-receipt');
        expect(receipt).toHaveTextContent('Receipt: rcpt-1');
        expect(receipt).not.toHaveTextContent(SUBJECT);
        expect(screen.getByLabelText('Value that identifies the person')).toHaveValue('');
    });

    it('the receipt names tables, counts and what stays outside, never the person', () => {
        const text = receiptText(RECEIPT, 'Client desk', (_k: string, en: string, v?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (_m, n: string) => String(v?.[n] ?? '')));
        expect(text).toContain('- Contacts (raw): 2 rows, 0 set-aside values; searched in E-mail, Phone');
        expect(text).toContain('- CRM (the system the data comes from)');
        expect(text).toContain('Model tables made from it, refreshed without the person:\n- Contacts\n');
        expect(text).toContain('Pictures in time emptied, whose past periods cannot be filled again:\n- Per city per month\n');
        expect(text).not.toContain(SUBJECT);
    });
});
