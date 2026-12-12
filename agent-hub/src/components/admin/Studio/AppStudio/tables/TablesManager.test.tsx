import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('../studioAppsApi', () => {
    const studioAppsApi = { getSchema: vi.fn(), saveSchema: vi.fn(), previewSchema: vi.fn() };
    return { studioAppsApi, default: studioAppsApi };
});
vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});
vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
// The relationship canvas is covered by RelationshipsTab.test.jsx. Here we only
// care that the tab hangs off the same model and the same Save — mounting real
// ReactFlow for that would cost more than the assertion is worth.
vi.mock('./RelationshipsTab', () => ({
    default: ({ tables, onChange }: { tables?: unknown[]; onChange: (...args: unknown[]) => void }) => (
        <button type="button" data-testid="relations" onClick={() => onChange(tables)}>
            {tables!.length} tables on the map
        </button>
    ),
}));

import TablesManager from './TablesManager';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import type { EditorChromeValue } from '../editor/EditorChromeContext';
import { authFetch } from '@/utils/helpers';
import toast from '@/components/shared/Toast';
import { studioAppsApi } from '../studioAppsApi';
import { goLiveApi } from '../tests/goLiveApi';
import { collabApi } from '../collab/collabApi';
import { asMock } from '@/test/mocks';

/**
 * TablesManager owns the editable data model and the only Save. These tests
 * pin the two ways unsaved work used to disappear: the generators closed the
 * modal on top of pending edits, and the dirty flag was cleared by a save that
 * had started BEFORE those edits existed. Plus the Rows tab's one hard rule —
 * a table with no storage behind it yet cannot show rows, and must say so.
 */

const TABLE = {
    id: 'tbl_a', key: 'invoices', name: 'Invoices',
    fields: [{ id: 'fld_aaa111', key: 'amount', name: 'Amount', type: 'number' }],
};

const DEFINITION = {
    screens: [{ id: 'scr_1', name: 'Home', sections: [{ id: 'sec_1', children: [] }] }],
};

/** `chrome`: the editor's handles, as the shell provides them around the data view. */
function renderManager(props = {}, chrome: EditorChromeValue | null = null) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onCommit = vi.fn();
    const onClose = vi.fn();
    const utils = render(
        <QueryClientProvider client={qc}>
            <EditorChromeContext.Provider value={chrome}>
                <TablesManager
                    open
                    appId="app1"
                    definition={DEFINITION}
                    screenId="scr_1"
                    onCommit={onCommit}
                    onClose={onClose}
                    {...props}
                />
            </EditorChromeContext.Provider>
        </QueryClientProvider>,
    );
    return { onCommit, onClose, ...utils };
}

/** Type into the selected table's name box (one model edit). */
function editTableName(value: unknown) {
    fireEvent.change(screen.getByPlaceholderText('Invoices'), { target: { value } });
}

beforeEach(() => {
    vi.clearAllMocks();
    asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 1, tables: [TABLE] }, modelVersion: 3 });
    asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: true, version: 4 });
    // useAppTables — the table already exists server-side, so the generators show.
    asMock(authFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ tables: [TABLE] }) });
});

describe('TablesManager', () => {
    it('opens at one height, the same while loading as with the tables in it', async () => {
        renderManager();
        // A centred dialog sized by its content moved as the spinner gave way to the tables.
        expect(screen.getByTestId('tables-manager')).toHaveClass('h-[90vh]');
        expect(await screen.findByPlaceholderText('Invoices')).toBeInTheDocument();
        expect(screen.getByTestId('tables-manager')).toHaveClass('h-[90vh]');
    });

    it('saves pending edits BEFORE a generator closes the modal', async () => {
        const { onCommit } = renderManager();
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /make a form/i }));

        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalled());
        expect(asMock(studioAppsApi.saveSchema).mock.calls[0][1].tables[0].name).toBe('Bills');
        await waitFor(() => expect(onCommit).toHaveBeenCalled());
    });

    it('does not drop the form on the screen when that save fails', async () => {
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: false, invalid: true, errors: ['nope'] });
        const { onCommit, onClose } = renderManager();
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /make a form/i }));

        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(onCommit).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('keeps edits made WHILE a save is in flight marked as unsaved', async () => {
        let release;
        asMock(studioAppsApi.saveSchema).mockImplementation(() => new Promise((resolve) => { release = () => resolve({ ok: true, version: 4 }); }));
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        const saveButton = screen.getByRole('button', { name: /save changes/i });
        await userEvent.click(saveButton);

        // The user keeps typing while the request is out.
        editTableName('Bills 2026');
        release!();

        await waitFor(() => expect((saveButton as HTMLInputElement).disabled).toBe(false));
        expect((screen.getByPlaceholderText('Invoices') as HTMLInputElement).value).toBe('Bills 2026');
    });

    it('a refused type conversion opens the dialog with counts and examples; clearing saves again with onUnconvertible clear', async () => {
        const user = userEvent.setup();
        const refused = { ok: false, conversionRefused: true, conversions: [{ table: 'invoices', field: 'amount', from: 'text', to: 'number', rows: 5, unconvertible: 2 }] };
        asMock(studioAppsApi.saveSchema).mockResolvedValueOnce(refused).mockResolvedValueOnce({ ok: true, version: 5, report: { converted: [{ rows: 5 }] } });
        asMock(studioAppsApi.previewSchema).mockResolvedValue({ dryRun: true, report: { converted: [{ ...refused.conversions[0], samples: ['12,50', 'n/a'] }] } });
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await user.click(screen.getByRole('button', { name: /save changes/i }));

        // The field by the names the draft gives it (the table was just renamed), never by its keys.
        expect(await screen.findByText('Bills › Amount: 2 of 5 values cannot become Number')).toBeTruthy();
        expect(screen.getByText('For example: “12,50”, “n/a”')).toBeTruthy();
        const confirm = screen.getByRole('button', { name: /save and clear them/i }) as HTMLButtonElement;
        expect(confirm.disabled).toBe(true);
        await user.click(screen.getByLabelText(/clear the values that cannot be converted/i));
        await user.click(confirm);

        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(2));
        expect(asMock(studioAppsApi.saveSchema).mock.calls[1][3]).toEqual({ onUnconvertible: 'clear' });
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Data model saved — 5 row values updated.'));
        expect(asMock(studioAppsApi.saveSchema).mock.calls[0][3]).toEqual({});
    });

    // The refusal as the server sends it (appStudio/goLive/modelGate.mts): a line per finding with
    // what it needs, the keys still unacknowledged, the names still without a reason.
    const REMOVED = 'name_removed:field:invoices.amount';
    const WIDER = 'access_wider:table:invoices:read:sales';
    const LINES = [
        { key: REMOVED, code: 'name_removed', need: 'reason', text: 'Field invoices.amount was published and is gone.' },
        { key: WIDER, code: 'access_wider', need: 'ack', text: 'Role sales can now read invoices.' },
    ];
    async function refusedSave(code: string, sentence: string) {
        const goLive = { lines: LINES, missingAcks: [WIDER], missingReasons: [{ kind: 'field', name: 'invoices.amount' }],
            changeRoute: [{ kind: 'retire_field', table: 'invoices', field: 'amount', fieldName: 'Invoices › Amount', where: ['Home'] }] };
        // The second answer is the save with the answers; under block there is none.
        asMock(studioAppsApi.saveSchema)
            .mockResolvedValueOnce({ ok: false, code, error: sentence, goLive })
            .mockResolvedValue({ ok: true, version: 6 });
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        expect(await screen.findByText(sentence)).toBeTruthy();
    }

    it('a save the check of the live app refuses for a removed name asks its reason, and saves again with the reason and the acknowledgement', async () => {
        const user = userEvent.setup();
        await refusedSave('golive.needs_reason', 'Say why invoices.amount is gone before this data model change is saved.');
        expect(screen.getByText('Retire Invoices › Amount first: take it off Home, publish, then remove it.')).toBeTruthy();
        const saveButton = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
        await user.click(screen.getByLabelText('Acknowledge'));
        expect(saveButton.disabled).toBe(true);
        await user.type(screen.getByLabelText('Why is it gone?'), 'Merged into total');
        expect(saveButton.disabled).toBe(false);
        await user.click(saveButton);

        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(2));
        expect(asMock(studioAppsApi.saveSchema).mock.calls[1][3]).toEqual({
            goLiveAcks: [WIDER],
            removedNameReasons: [{ kind: 'field', name: 'invoices.amount', reason: 'Merged into total' }],
        });
    });

    it('under block the dialog asks a second person about the refused save itself', async () => {
        const ask = vi.spyOn(goLiveApi, 'askSecondPerson').mockResolvedValue({ ok: true });
        await refusedSave('golive.needs_second_person', 'A second person acknowledges this before this data model change is saved.');
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Ask a second person' }));

        await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
        const [appId, keys, model] = ask.mock.calls[0];
        expect([appId, keys]).toEqual(['app1', [WIDER]]);
        expect((model as { tables: Array<{ name: string }> }).tables[0].name).toBe('Bills');
        expect(toast.success).toHaveBeenCalledWith('The other builders of this app are asked to acknowledge.');
    });

    it('a save that would break the app\'s code shows the type error before anything is sent; "Save anyway" sends it', async () => {
        const user = userEvent.setup();
        const diagnostic = { file: 'components/OrderTable/index.tsx', line: 4, col: 12, code: 'TS2339', message: "Property 'amount' does not exist on type 'BfRow_invoices'." };
        asMock(authFetch).mockImplementation(async (url: string) => ({
            ok: true, status: 200,
            json: async () => (String(url).includes('/code/check-model') ? { changed: true, ok: false, diagnostics: [diagnostic] } : { tables: [TABLE] }),
        }));
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await user.click(screen.getByRole('button', { name: /save changes/i }));

        expect(await screen.findByText(/TS2339 Property 'amount' does not exist/)).toBeTruthy();
        expect(studioAppsApi.saveSchema).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Save anyway' }));
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(screen.queryByText(/TS2339/)).toBeNull());
    });

    it('a save that breaks the code AND has values that cannot convert: each answer holds, the save goes through', async () => {
        const user = userEvent.setup();
        const checks = () => asMock(authFetch).mock.calls.filter(([url]) => String(url).includes('/code/check-model'));
        asMock(authFetch).mockImplementation(async (url: string) => ({
            ok: true, status: 200,
            json: async () => (String(url).includes('/code/check-model') ? { changed: true, ok: false, diagnostics: [{ file: 'a.tsx', line: 1, col: 1, code: 'TS2322', message: 'Nope.' }] } : { tables: [TABLE] }),
        }));
        const refused = { ok: false, conversionRefused: true, conversions: [{ table: 'invoices', field: 'amount', from: 'text', to: 'number', rows: 5, unconvertible: 2 }] };
        asMock(studioAppsApi.saveSchema).mockResolvedValueOnce(refused).mockResolvedValueOnce({ ok: true, version: 5 });
        asMock(studioAppsApi.previewSchema).mockResolvedValue(null);
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await user.click(screen.getByRole('button', { name: /save changes/i }));
        await user.click(await screen.findByRole('button', { name: 'Save anyway' }));
        await user.click(await screen.findByLabelText(/clear the values that cannot be converted/i));
        await user.click(screen.getByRole('button', { name: /save and clear them/i }));

        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(2));
        expect(asMock(studioAppsApi.saveSchema).mock.calls[1][3]).toEqual({ onUnconvertible: 'clear' });
        expect(checks()).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Save anyway' })).toBeNull();
    });

    it('a failed recompute says which field and why, in fixed words', async () => {
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: false, migrationFailed: true, failure: { reason: 'division_by_zero', table: 'invoices', field: 'ratio' } });
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('invoices.ratio: the expression divides by zero for at least one row. Nothing was saved.'));
    });

    it('opens the saved table’s rows on the Rows tab', async () => {
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        await userEvent.click(screen.getByRole('button', { name: /^Rows$/ }));
        expect((await screen.findAllByRole('button', { name: /paste from a spreadsheet/i })).length).toBeGreaterThan(0);
        // The table list stays put, so another table's rows are one click away.
        expect(screen.getByRole('button', { name: 'Invoices' })).toBeTruthy();
    });

    it('keeps Rows shut — and explains why — until the table has been saved', async () => {
        asMock(authFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ tables: [] }) });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const rowsTab = screen.getByRole('button', { name: /^Rows$/ });
        expect((rowsTab as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByText('Save the table to start adding rows.')).toBeTruthy();
    });

    it('links two tables from the Relationships tab and saves it with everything else', async () => {
        const OTHER = { id: 'tbl_b', key: 'lines', name: 'Lines', fields: [] };
        asMock(studioAppsApi.getSchema).mockResolvedValue({
            model: { modelVersion: 1, tables: [TABLE, OTHER] }, modelVersion: 3,
        });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        await userEvent.click(screen.getByRole('button', { name: /^Relationships$/ }));
        // Lazily loaded — ReactFlow is a lot of code for a tab most sessions
        // never open — so the tab arrives on a later tick.
        expect((await screen.findByTestId('relations')).textContent).toBe('2 tables on the map');

        await userEvent.click(screen.getByRole('button', { name: /^Tables$/ }));
        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalled());
        expect(asMock(studioAppsApi.saveSchema).mock.calls[0][1].tables.map((t: { id: string }) => t.id)).toEqual(['tbl_a', 'tbl_b']);
    });

    it('a save that changed the derived-field rules fills the stored rows by itself; one that did not, starts nothing', async () => {
        const RULES = [
            { id: 'dr_one111', kind: 'expr', target: 'amount', expr: '1' },
            { id: 'dr_two222', kind: 'expr', target: 'amount', expr: '2' },
        ];
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 1, tables: [{ ...TABLE, derive: RULES }] }, modelVersion: 3 });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const runs = () => asMock(authFetch).mock.calls.filter(([url, init]) => String(url).endsWith('/data/tables/tbl_a/derive/run') && (init as RequestInit | undefined)?.method === 'POST');
        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(1));
        expect(runs()).toHaveLength(0);

        await userEvent.click(screen.getAllByRole('button', { name: 'Remove this rule' })[0]);
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalledTimes(2));
        expect(asMock(studioAppsApi.saveSchema).mock.calls[1][1].tables[0].derive).toEqual([RULES[1]]);
        await waitFor(() => expect(runs()).toHaveLength(1));
        expect(JSON.parse(String((runs()[0][1] as RequestInit).body))).toEqual({ dryRun: false });
    });

    it('"Split a column…" opens the wizard on the selected table, on the right', async () => {
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        await userEvent.click(screen.getByRole('button', { name: 'Split a column…' }));
        expect(await screen.findByText('Split a column')).toBeTruthy();
        expect(screen.getByText('Step 1 of 4: The column')).toBeTruthy();
        expect(screen.getByRole('combobox', { name: 'The column to split' })).toBeTruthy();
    });

    it('a file import still waiting for its table is not sent, and does not keep the model unsaved after a save', async () => {
        const MAIL = { id: 'tbl_mail', key: 'mail', name: 'Mail', fields: [{ id: 'fld_mmm111', key: 'provider_message_id', name: 'Message id', type: 'text' }] };
        asMock(studioAppsApi.getSchema).mockResolvedValue({
            model: {
                modelVersion: 1, tables: [TABLE, MAIL],
                connectors: [{ id: 'conn_mail01', kind: 'mailbox', name: 'Orders inbox', provider: 'outlook', sync: { tableId: 'tbl_mail' }, fileImport: {} }],
            },
            modelVersion: 3,
        });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        const saveButton = screen.getByRole('button', { name: /save changes/i }) as HTMLButtonElement;
        await userEvent.click(saveButton);
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalled());
        expect(asMock(studioAppsApi.saveSchema).mock.calls[0][1].connectors[0].fileImport).toBeUndefined();
        await waitFor(() => expect(saveButton.disabled).toBe(true));
    });

    it('says which connector is unfinished instead of failing the whole save', async () => {
        asMock(studioAppsApi.getSchema).mockResolvedValue({
            model: { modelVersion: 1, tables: [TABLE], connectors: [{ id: 'conn_aaa111', kind: 'rest', name: 'Prices' }] },
            modelVersion: 3,
        });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(asMock(toast.error).mock.calls.at(-1)![0]).toMatch(/Prices.*web address/i);
        expect(studioAppsApi.saveSchema).not.toHaveBeenCalled();
    });

    it('the Connectors tab opens the Sources subtab of the Data view', async () => {
        const onOpenSources = vi.fn();
        renderManager({ onOpenSources });
        await screen.findByPlaceholderText('Invoices');
        await userEvent.click(screen.getByRole('button', { name: 'Connectors' }));
        await userEvent.click(within(screen.getByTestId('sources-link')).getByRole('button', { name: 'Open Sources' }));
        expect(onOpenSources).toHaveBeenCalledTimes(1);
    });

    it('marks a table with a change that waits for the owner, in the list and above its designer', async () => {
        onTestFinished(() => { vi.mocked(collabApi.listPendingChanges).mockRestore(); });
        vi.spyOn(collabApi, 'listPendingChanges').mockResolvedValue({ changes: [
            { id: 'chg_1', target: 'data_model', part: 'model:table:tbl_a', reasons: [], status: 'pending', createdBy: 'u2', decidedBy: null, createdAt: null, decidedAt: null },
        ] });
        renderManager();
        expect(await screen.findByTestId('table-held-mark')).toHaveTextContent('A change waits for the owner');
        expect(screen.getByTestId('table-held-note')).toHaveTextContent('A builder’s change to this table waits for your decision');
        expect(collabApi.listPendingChanges).toHaveBeenCalledWith('app1');
    });

    it.each([
        ['a source that loads into it', { id: 'conn_src001', kind: 'rest', name: 'Orders file', load: { target: 'tbl_a' } }, 'is a source of this app and loads into this table. Remove the source on the Sources tab', true],
        ['a mailbox that imports files into it', { id: 'conn_mail01', kind: 'mailbox', name: 'Inbox', fileImport: { tableId: 'tbl_a' } }, 'fills this table. Stop it filling the table first', false],
    ])('deleting a table that %s asks nothing and says where it is stopped, never a refused save', async (_what, connector, sentence, toSources) => {
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 1, tables: [TABLE], connectors: [connector] }, modelVersion: 3 });
        const onOpenSources = vi.fn();
        renderManager({ onOpenSources });
        await screen.findByPlaceholderText('Invoices');
        await userEvent.click(screen.getByRole('button', { name: 'Delete Invoices' }));
        expect(asMock(toast.error).mock.calls.at(-1)![0]).toContain(`“${connector.name}” ${sentence}`);
        expect(screen.queryByRole('button', { name: 'Delete table' })).toBeNull();
        // A source goes on the Sources tab; any other connector is stopped on the Connectors tab.
        expect(onOpenSources).toHaveBeenCalledTimes(toSources ? 1 : 0);
        if (!toSources) expect(screen.getByTestId('sources-link')).toBeInTheDocument();
        expect(studioAppsApi.saveSchema).not.toHaveBeenCalled();
    });

    it('with unsaved changes, deleting a source\'s table only says where it goes: the designer stays open and keeps the changes', async () => {
        const connector = { id: 'conn_src001', kind: 'rest', name: 'Orders file', load: { target: 'tbl_a' } };
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 1, tables: [TABLE], connectors: [connector] }, modelVersion: 3 });
        const onOpenSources = vi.fn();
        renderManager({ onOpenSources });
        await screen.findByPlaceholderText('Invoices');
        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: 'Delete Bills' }));
        expect(asMock(toast.error).mock.calls.at(-1)![0]).toContain('Remove the source on the Sources tab');
        expect(onOpenSources).not.toHaveBeenCalled();
        expect((screen.getByPlaceholderText('Invoices') as HTMLInputElement).value).toBe('Bills');
    });
});

describe('TablesManager — a save that rewrote the app definition', () => {
    const REWRITTEN = { ...DEFINITION, meta: { name: 'Rewritten by the save' } };

    function editorChrome() {
        const order: string[] = [];
        const chrome = {
            appId: 'app1',
            flush: vi.fn(async () => { order.push('flush'); return { ok: true }; }),
            adoptServerDefinition: vi.fn(() => true),
        };
        asMock(studioAppsApi.saveSchema).mockImplementation(async () => { order.push('save'); return { ok: true, version: 4, definitionVersion: 8, definition: REWRITTEN }; });
        return { chrome, order };
    }

    it('saves the editor\'s definition first, then adopts the definition the answer carries', async () => {
        const { chrome, order } = editorChrome();
        renderManager({}, chrome);
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

        await waitFor(() => expect(chrome.adoptServerDefinition).toHaveBeenCalledWith(REWRITTEN, 8));
        expect(order).toEqual(['flush', 'save']);
    });

    it('a form made right after such a save goes onto the adopted definition, so committing it keeps the rewrite', async () => {
        const { chrome } = editorChrome();
        const { onCommit } = renderManager({}, chrome);
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /make a form/i }));

        await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
        const committed = onCommit.mock.calls[0][0];
        expect(committed.meta).toEqual(REWRITTEN.meta);
        expect(committed.screens[0].sections[0].children).toHaveLength(1);
    });

    it('adopts nothing when the answer carries no rewritten definition', async () => {
        const { chrome } = editorChrome();
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: true, version: 4 });
        renderManager({}, chrome);
        await screen.findByPlaceholderText('Invoices');

        editTableName('Bills');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(chrome.flush).toHaveBeenCalled();
        expect(chrome.adoptServerDefinition).not.toHaveBeenCalled();
    });
});

/**
 * THE TWO TABLE KINDS on screen.
 *
 * A table with its own storage and a table that takes its rows from a Studio
 * datatable (model.tables[].source) behave differently — editing columns does
 * nothing there, rows cannot be edited here, and a read-only link cannot carry
 * a form. Two rows that look identical and behave differently leave the user
 * unable to derive the rules, and he then blames himself. So: a visible difference.
 */
const LINKED = {
    id: 'tbl_b', key: 'orders', name: 'Orders',
    fields: [{ id: 'fld_bbb222', key: 'total', name: 'Total', type: 'number' }],
    source: { kind: 'datatable', datatableId: 'tbl_dt0001', mode: 'read' },
};

/** Model met de gekoppelde tabel als EERSTE (dus geselecteerd bij openen). */
function withLinked(source = LINKED.source) {
    const linked = { ...LINKED, source };
    asMock(studioAppsApi.getSchema).mockResolvedValue({
        model: { modelVersion: 1, tables: [linked, TABLE] }, modelVersion: 3,
    });
    // Both tables exist server-side, so the generators are visible and the
    // button choice is really about the KIND and not about “not yet saved”.
    asMock(authFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ tables: [linked, TABLE] }) });
}

describe('TablesManager — loaded and transformed tables', () => {
    it.each(['raw', 'model'])('sends a %s table to the tool that owns it and prevents invalid writes', async (layer) => {
        const table = { ...TABLE, layer };
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 5, tables: [table] }, modelVersion: 5 });
        asMock(authFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ tables: [table] }) });
        const onOpenSources = vi.fn();
        const onOpenModel = vi.fn();
        renderManager({ onOpenSources, onOpenModel });
        await screen.findByTestId('managed-table');
        expect(screen.getByRole('button', { name: 'Rows' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: /Make a form|Empty all tables|Delete Invoices|Add field/ })).toBeNull();
        expect(!!screen.queryByRole('button', { name: 'Make a grid' })).toBe(layer === 'model');
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: layer === 'model' ? 'Edit steps' : 'Sources' }));
        if (layer === 'model') expect(onOpenModel).toHaveBeenCalledWith(TABLE.id);
        else expect(onOpenSources).toHaveBeenCalledOnce();
    });
});

describe('TablesManager — table source (linked vs own storage)', () => {
    it('marks a linked table in the list and leaves an own-storage table’s name alone', async () => {
        withLinked();
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        // De gekoppelde rij zegt het in haar toegankelijke naam én zichtbaar.
        expect(screen.getByRole('button', { name: /Orders — linked to a Studio table/i })).toBeTruthy();
        expect(screen.getByText('Linked')).toBeTruthy();
        // De bestaande soort houdt exact de naam die hij had.
        expect(screen.getByRole('button', { name: 'Invoices' })).toBeTruthy();
    });

    it('names the Studio table and the access mode in the source strip', async () => {
        withLinked();
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const strip = screen.getByTestId('table-source-strip');
        expect(strip.textContent).toMatch(/Linked to a Studio table/);
        // BIJ NAAM: zonder de id is er niets aan te wijzen als de koppeling breekt.
        expect(strip.textContent).toMatch(/tbl_dt0001/);
        expect(strip.textContent).toMatch(/Read only/);
    });

    it('says plainly that an own-storage table keeps its rows in the app', async () => {
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const strip = screen.getByTestId('table-source-strip');
        expect(strip.textContent).toMatch(/Stored in this app/);
        expect(strip.textContent).not.toMatch(/tbl_dt/);
    });

    it('keeps Rows shut for a linked table — those rows live somewhere else', async () => {
        withLinked();
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const rowsTab = screen.getByRole('button', { name: /^Rows$/ });
        expect((rowsTab as HTMLInputElement).disabled).toBe(true);
        expect(rowsTab.getAttribute('title')).toMatch(/live in a Studio table/i);
        expect(screen.getByText('Rows come from a Studio table.')).toBeTruthy();
    });

    it('offers no form for a read-only link, and says why — a grid still works', async () => {
        withLinked({ kind: 'datatable', datatableId: 'tbl_dt0001', mode: 'read' });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        expect(screen.queryByRole('button', { name: /make a form/i })).toBeNull();
        expect(screen.getByText(/This link is read only/i)).toBeTruthy();
        expect(screen.getByRole('button', { name: /make a grid/i })).toBeTruthy();
    });

    it('offers the form again when the link is readwrite', async () => {
        withLinked({ kind: 'datatable', datatableId: 'tbl_dt0001', mode: 'readwrite' });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        expect(screen.getByRole('button', { name: /make a form/i })).toBeTruthy();
        expect(screen.getByTestId('table-source-strip').textContent).toMatch(/Read and write/);
    });

    it('an unknown mode narrows — never shown as write, never shown as plain read', async () => {
        withLinked({ kind: 'datatable', datatableId: 'tbl_dt0001', mode: 'readWrite' });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const strip = screen.getByTestId('table-source-strip');
        expect(strip.textContent).toMatch(/Unknown access/i);
        expect(strip.textContent).not.toMatch(/Read and write/);
        expect(screen.queryByRole('button', { name: /make a form/i })).toBeNull();
    });

    it('a source kind this version does not know is never shown as own storage', async () => {
        withLinked({ kind: 'spreadsheet', datatableId: 'tbl_dt0001', mode: 'read' });
        renderManager();
        await screen.findByPlaceholderText('Invoices');

        const strip = screen.getByTestId('table-source-strip');
        expect(strip.textContent).not.toMatch(/Stored in this app/);
        expect(strip.textContent).toMatch(/does not recognise/i);
        expect((screen.getByRole('button', { name: /^Rows$/ }) as HTMLButtonElement).disabled).toBe(true);
    });
});

/**
 * "Start clean": the Empty actions live in the table list, only for someone who
 * may edit; the dialog makes the owner type the app's name, and a 409
 * referenced_by is answered by widening the list. Everything goes through the
 * mocked authFetch, so the real api function is under test.
 */
const PARENTS = { id: 'tbl_p', key: 'customers', name: 'Customers', fields: [], rowCount: 12 };
const CHILD = { id: 'tbl_c', key: 'orders', name: 'Orders', fields: [], rowCount: 3 };

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => null } });

let emptyReplies: Array<ReturnType<typeof json>>;

function route(url: string) {
    if (url.endsWith('/data/empty')) return emptyReplies.shift() ?? json(200, { emptied: [], skipped: [], connectorsReset: 0, files: 0 });
    return json(200, { tables: [PARENTS, CHILD] });
}

function renderEmptyManager(props = {}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <TablesManager open appId="app1" appName="Shop" definition={null} screenId={null} {...props} />
        </QueryClientProvider>,
    );
}

const emptyCalls = () => asMock(authFetch).mock.calls.filter(([url]) => String(url).endsWith('/data/empty'));

describe('TablesManager — empty tables', () => {
    beforeEach(() => {
        emptyReplies = [];
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 1, tables: [PARENTS, CHILD] }, modelVersion: 1 });
        asMock(authFetch).mockImplementation(async (url: string) => route(String(url)));
    });

    it('shows no Empty action to someone who may not edit', async () => {
        renderEmptyManager({ canEmpty: false });
        await screen.findByRole('button', { name: 'Customers' });
        expect(screen.queryByRole('button', { name: /^empty/i })).toBeNull();
    });

    it('keeps Delete all rows disabled until the app name is typed, then empties all tables without tableIds', async () => {
        emptyReplies.push(json(200, { emptied: [{ tableId: 'tbl_p', key: 'customers', rows: 12 }, { tableId: 'tbl_c', key: 'orders', rows: 3 }], skipped: [], connectorsReset: 1, files: 2 }));
        renderEmptyManager();
        await userEvent.click(await screen.findByRole('button', { name: 'Empty all tables' }));

        const confirm = screen.getByRole('button', { name: 'Delete all rows' });
        expect(confirm).toBeDisabled();
        expect(screen.getByText('12 rows')).toBeInTheDocument();
        await userEvent.type(screen.getByLabelText(/type the app/i), '  shop ');
        expect(confirm).toBeEnabled();
        await userEvent.click(confirm);

        await waitFor(() => expect(emptyCalls()).toHaveLength(1));
        expect(JSON.parse(emptyCalls()[0][1].body)).toEqual({});
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('15 rows and 2 files deleted, 1 connectors reset')));
    });

    it('empties one table by id and widens the list when the server says another table still points at it', async () => {
        emptyReplies.push(
            json(409, { error: 'referenced', code: 'referenced_by', tables: [{ tableId: 'tbl_p', key: 'customers', referencedBy: ['orders'] }] }),
            json(200, { emptied: [], skipped: [], connectorsReset: 0, files: 0 }),
        );
        renderEmptyManager();
        await userEvent.click(await screen.findByRole('button', { name: 'Empty Customers' }));
        await userEvent.type(screen.getByLabelText(/type the app/i), 'Shop');
        await userEvent.click(screen.getByRole('button', { name: 'Delete all rows' }));

        expect(JSON.parse(emptyCalls()[0][1].body)).toEqual({ tableIds: ['tbl_p'] });
        expect(await screen.findByText('Empty orders too — it still points at customers')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Include these tables' }));

        await waitFor(() => expect(emptyCalls()).toHaveLength(2));
        expect(JSON.parse(emptyCalls()[1][1].body)).toEqual({ tableIds: ['tbl_p', 'tbl_c'] });
    });

    it('shows the server’s sentence when emptying fails', async () => {
        emptyReplies.push(json(403, { error: 'Only the owner may do this.' }));
        renderEmptyManager();
        await userEvent.click(await screen.findByRole('button', { name: 'Empty all tables' }));
        await userEvent.type(screen.getByLabelText(/type the app/i), 'Shop');
        await userEvent.click(screen.getByRole('button', { name: 'Delete all rows' }));
        expect(await screen.findByText('Only the owner may do this.')).toBeInTheDocument();
    });
});

describe('TablesManager — an app whose data is not on the new database yet', () => {
    const BIKES = {
        id: 'tbl_bikes01', key: 'bikes', name: 'Bikes',
        fields: [
            { id: 'fld_brand1', key: 'brand', name: 'Brand', type: 'text' },
            { id: 'fld_size01', key: 'frame_size', name: 'Frame size', type: 'number', subtype: 'integer' },
            { id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'computed', computed: { type: 'integer', stored: true, expr: 'size_code_of(frame_size)' } },
        ],
    };
    const PROBLEM = {
        table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001',
        reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.',
        detail: 'function size_code_of(bigint) does not exist',
    };

    beforeEach(() => {
        asMock(studioAppsApi.getSchema).mockResolvedValue({
            model: { modelVersion: 5, tables: [BIKES] }, modelVersion: 5,
            engine: 'sqlite', engineMoveOnSave: true, engineMigrationError: 'refused', engineMigrationProblems: [PROBLEM],
        });
        asMock(authFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ tables: [BIKES] }) });
    });

    it('names the field and why, in plain words', async () => {
        renderManager();
        expect(await screen.findByText('The data of this app is not on the new database yet')).toBeInTheDocument();
        expect(screen.getByText('bikes.size_code')).toBeInTheDocument();
        expect(screen.getByText(/calls a function the new database does not have/)).toBeInTheDocument();
        expect(screen.getByText('function size_code_of(bigint) does not exist')).toBeInTheDocument();
    });

    it('says nothing for an app that is on the new database', async () => {
        asMock(studioAppsApi.getSchema).mockResolvedValue({ model: { modelVersion: 5, tables: [BIKES] }, modelVersion: 5, engine: 'pg', engineMoveOnSave: false });
        renderManager();
        await screen.findByPlaceholderText('Invoices');
        expect(screen.queryByText('The data of this app is not on the new database yet')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    });

    it('"Edit field" opens the field in the designer', async () => {
        renderManager();
        await userEvent.click(await screen.findByRole('button', { name: 'Edit field' }));
        // The collapsed field row opened: its expression is on screen, with the cursor in the row.
        await waitFor(() => expect(screen.getByDisplayValue('Size code')).toHaveFocus());
    });

    it('"Keep its current values" makes the field plain in the draft, and saving moves the data', async () => {
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: true, version: 6, moved: true, report: {} });
        renderManager();
        await userEvent.click(await screen.findByRole('button', { name: 'Keep its current values as a plain field' }));
        expect(screen.getByText('Changed. Save the data model to move the data.')).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(studioAppsApi.saveSchema).toHaveBeenCalled());
        const sent = asMock(studioAppsApi.saveSchema).mock.calls[0][1] as { tables: Array<{ fields: unknown[] }> };
        expect(sent.tables[0].fields[2]).toEqual({ id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'number', subtype: 'integer' });
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Data model saved. The data of this app is now on the new database.'));
        expect(screen.queryByText('The data of this app is not on the new database yet')).not.toBeInTheDocument();
    });

    it('a save that moved the data and left values empty says how many', async () => {
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: true, version: 6, moved: true, report: { emptied: { values: 3, relations: 2 } } });
        renderManager();
        await screen.findByText('bikes.size_code');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        await waitFor(() => expect(toast.info).toHaveBeenCalledWith(
            'Data model saved. The data of this app is now on the new database. 5 values did not fit their field and were left empty.'));
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('can be saved unchanged, and a refused move shows what is left', async () => {
        const other = { ...PROBLEM, field: 'brand', fieldId: 'fld_brand1', reasonId: 'invalid_value', reason: 'x', detail: undefined };
        asMock(studioAppsApi.saveSchema).mockResolvedValue({ ok: false, migrationFailed: true, failure: { reason: 'invalid_value', table: 'bikes', field: 'brand' }, problems: [other] });
        renderManager();
        await screen.findByText('bikes.size_code');
        await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
        expect(await screen.findByText('bikes.brand')).toBeInTheDocument();
        expect(screen.queryByText('bikes.size_code')).not.toBeInTheDocument();
        expect(toast.error).toHaveBeenCalled();
    });
});
