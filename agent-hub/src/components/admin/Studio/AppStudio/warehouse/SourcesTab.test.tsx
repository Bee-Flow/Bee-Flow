import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import toast from '@/components/shared/Toast';
import { DataView } from '../editor/EditorViews';
import { AppPlaceContext } from '../editor/appPlace';
import SourcesTab from './SourcesTab';
import { asBuilder } from '../collab/buildRights.testkit';
import { durationText } from './sourcesModel';
import { fakeApi, RUN, SOURCE, VIEW } from './warehouse.testkit';

/**
 * The Sources subtab: each source with its state and what its owner can do (Confirm, Load now,
 * Pause, Resume), every load of the selected source (a failed one too) with status, rows, duration
 * and what happened as a sentence (the code only under Details), the raw data,
 * the reason loading is off, and the declaration of a zero-knowledge organisation. The Data view
 * has the subtabs Tables, Sources, Models, Map and Variables. The api is handed in.
 */

describe('SourcesTab', () => {
    it('lists a source with its state and every load of it, a failed one with what went wrong as a sentence', async () => {
        const api = fakeApi(VIEW());
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByText('Orders')).toBeInTheDocument();
        expect(screen.getByText(/Orders \(raw\) · Only what changed · Every 60 min · Loads on your behalf/)).toBeInTheDocument();
        const rows = await screen.findAllByRole('row');
        const failed = rows.find((r) => r.getAttribute('data-run-status') === 'failed') as HTMLElement;
        expect(within(failed).getByText(/The rows of the source do not have the columns chosen to identify a row/)).toBeInTheDocument();
        expect(within(failed).getByText('900 ms')).toBeInTheDocument();
        const done = rows.find((r) => r.getAttribute('data-run-status') === 'done') as HTMLElement;
        expect(within(done).getByText('1200 read · 1000 new · 150 changed · 50 refused')).toBeInTheDocument();
        expect(within(done).getByText('3 min 5 s')).toBeInTheDocument();
        expect(api.runs).toHaveBeenCalledWith('app-1', 'conn_orders');
        expect(screen.getByText(/Orders \(raw\) · 1000 rows/)).toBeInTheDocument();
    });

    it('shows only the current source columns, keeps unconnected tables findable and collapses wide schemas', async () => {
        const user = userEvent.setup();
        const base = VIEW().tables[0];
        const fields = Array.from({ length: 10 }, (_, index) => ({ key: 'column_' + index, type: 'number' }));
        const api = fakeApi(VIEW({ tables: [
            { ...base, fields },
            { ...base, id: 'tbl_items', key: 'items', name: 'Items', fields: [{ key: 'description', type: 'text' }] },
        ] }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByText('column_7')).toBeVisible();
        expect(screen.queryByText('column_8')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show 2 more' }));
        expect(screen.getByText('column_9')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Show less' }));
        expect(screen.queryByText('column_9')).toBeNull();
        expect(screen.getByText('description')).toBeVisible();
        await user.type(screen.getByRole('searchbox'), 'Orders');
        expect(screen.queryByText('description')).toBeNull();
    });

    it('keeps the load history on a visible source when searching or filtering by status', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW({ sources: [
            SOURCE({ lastRun: RUN({ rejected: 0 }) }),
            SOURCE({ id: 'products', name: 'Products', kind: 'file', lastRun: RUN({ status: 'failed' }),
                origin: { file: 'Catalogue.csv', host: null, integration: null, tool: null, connection: null } }),
            SOURCE({ id: 'stock', name: 'Stock', paused: true, block: 'paused', lastRun: null }),
        ] }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        const search = await screen.findByRole('searchbox', { name: /Find a source/ });
        await user.click(screen.getByRole('button', { name: 'Needs attention 1' }));
        expect(screen.getByText('Loads of Products')).toBeVisible();
        expect(screen.queryByText('Orders')).toBeNull();
        await user.type(search, 'catalogue');
        expect(screen.getByText('Products')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Paused 1' }));
        expect(screen.queryByText('Loads of Products')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(screen.getByText('Loads of Orders')).toBeVisible();
        expect(search).toHaveValue('');
    });

    it('shows the timestamp of a manual file load and prevents a duplicate load while running', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW({ sources: [
            SOURCE({ kind: 'file', everyMinutes: null, freshness: { lagSeconds: 1000, state: 'none', targetMinutes: null } }),
            SOURCE({ id: 'totals', name: 'Totals', lastRun: RUN({ status: 'running' }) }),
        ] }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        const orders = await screen.findByRole('button', { name: /^Orders/ });
        expect(orders).toHaveTextContent('Loaded ');
        expect(orders).not.toHaveTextContent('behind');
        expect(screen.getAllByRole('button', { name: 'Load now' })[1]).toBeDisabled();
        await user.click(screen.getByText('Totals'));
        expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Load now' })).toBeDisabled();
    });

    it('a builder is told that the owner adds and loads the sources, and reads nothing of them', async () => {
        const api = fakeApi(VIEW());
        renderWithClient(asBuilder(<SourcesTab appId="app-1" api={api} />));
        expect(screen.getByRole('note')).toHaveTextContent('The owner of the app adds, changes and loads its sources, with their own connections.');
        expect(screen.queryByText('Orders')).toBeNull();
        expect(api.overview).not.toHaveBeenCalled();
    });

    it('a failed load never shows a bare code: the sentence says what to do, the code and the source\'s text are under Details', async () => {
        const user = userEvent.setup();
        const problem = { reason: 'address_not_found', key: 'studio_warehouse.problem.address_not_found', values: { status: 404 }, text: 'The source answered that this address does not exist. Check the address of the source.' };
        const runs = [RUN({ status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (404)', problem }), RUN({ jobId: '5', status: 'failed', errorCode: 'something_new', error: 'Odd.' }),
            RUN({ jobId: '6', status: 'running', errorCode: 'warehouse_off', error: null, problem: null })];
        renderWithClient(<SourcesTab appId="app-1" api={fakeApi(VIEW(), runs)} />);
        expect(await screen.findByText(problem.text)).toBeInTheDocument();
        expect(screen.getAllByText(/Something went wrong during this load/)).toHaveLength(1);
        const details = screen.getAllByText('Details');
        expect(screen.getByText('Code: connector_failed')).not.toBeVisible();
        await user.click(details[0]);
        expect(screen.getByText('Code: connector_failed')).toBeVisible();
        expect(screen.getByText('connector fetch failed (404)')).toBeVisible();
    });

    it('a source that waits for its owner offers Confirm, not Load now; a confirmed one loads by hand', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW({ sources: [SOURCE({ confirmed: false, paused: true, pausedReason: 'installed', block: 'unconfirmed', lastRun: null })] }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByText(/Paused after install: confirm it to load/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Load now' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
        const success = vi.spyOn(toast, 'success');
        await user.click(screen.getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(api.confirm).toHaveBeenCalledWith('app-1', ['conn_orders']));
        await waitFor(() => expect(success).toHaveBeenCalledWith('The source is confirmed: it loads as you from now on.'));
        success.mockRestore();

        const ready = fakeApi(VIEW());
        renderWithClient(<SourcesTab appId="app-2" api={ready} />);
        await user.click(await screen.findByRole('button', { name: 'Load now' }));
        await waitFor(() => expect(ready.runNow).toHaveBeenCalledWith('app-2', 'conn_orders'));
    });

    it('says why loading is off, and shows the declaration of a zero-knowledge organisation with its accept button', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW({
            available: { ok: false, code: 'warehouse_consent_required', message: 'This organisation uses zero-knowledge encryption.' },
            declaration: { text: 'The declaration.', version: 1, tier: 'zk', required: true, accepted: false, acceptedAt: null },
        }));
        api.acceptDeclaration.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByRole('status')).toHaveTextContent(/uses zero-knowledge encryption/);
        await user.click(screen.getByRole('button', { name: 'Accept for the organisation' }));
        await waitFor(() => expect(api.acceptDeclaration).toHaveBeenCalledWith('org-1'));
        expect(await screen.findByText('Only an administrator of the organisation can accept this declaration.')).toBeInTheDocument();
    });

    it('a managed organisation sees the same declaration, with loading on and nothing to accept', async () => {
        renderWithClient(<SourcesTab appId="app-1" api={fakeApi(VIEW())} />);
        const declaration = await screen.findByRole('region', { name: 'Declaration' });
        // The declaration's text comes from the dictionary (translated); its English is the server's text.
        expect(within(declaration).getByText(/^Data that sources load into an app/)).toBeInTheDocument();
        expect(within(declaration).getByText(/does not use zero-knowledge encryption, so sources can load/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Accept for the organisation' })).not.toBeInTheDocument();
    });

    it('a paused source says so and offers Resume, not Confirm; Resume asks the server to resume it', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW({ sources: [SOURCE({ paused: true, pausedReason: 'owner', block: 'paused' })] }));
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByText(/Paused: loads nothing until you resume it/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Load now' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Resume' }));
        await waitFor(() => expect(api.pause).toHaveBeenCalledWith('app-1', 'conn_orders', false));
    });

    it('a load stopped at its page limit says so', async () => {
        renderWithClient(<SourcesTab appId="app-1" api={fakeApi(VIEW(), [RUN({ truncated: true })])} />);
        expect(await screen.findByText(/Stopped at the page limit/)).toBeInTheDocument();
    });
});

describe('DataView', () => {
    const dataView = (api: ReturnType<typeof fakeApi>) => <DataView app={{ id: 'app-1', name: 'Orders' } as never} definition={null} screenId={null} onCommit={() => {}} dispatch={() => {}} initialTab="variables" warehouse={api} />;
    const tabs = () => screen.getAllByRole('tab').map((tab) => tab.textContent?.trim());

    it('gives the owner direct access to sources and transformations', async () => {
        renderWithClient(dataView(fakeApi(VIEW())));
        await waitFor(() => expect(tabs()).toEqual(['Tables', 'Business rules', 'Sources', 'Transform', 'Measures', 'Analysis', 'Variables']));
        expect(screen.getByRole('tab', { name: 'Variables' })).toHaveAttribute('aria-selected', 'true');
    });

    it('a link to Sources opens the sources and selects their tab', async () => {
        const api = fakeApi(VIEW());
        renderWithClient(<DataView app={{ id: 'app-1', name: 'Orders' } as never} definition={null} screenId={null} onCommit={() => {}} dispatch={() => {}} initialTab="sources" warehouse={api} />);
        expect(await screen.findByRole('tab', { name: 'Sources' })).toHaveAttribute('aria-selected', 'true');
        expect(await screen.findByTestId('warehouse-sources')).toBeInTheDocument();
    });

    it('tells the open app which subtab is shown, so the address keeps it across a reload', async () => {
        const user = userEvent.setup();
        const reportDataTab = vi.fn();
        renderWithClient(<AppPlaceContext.Provider value={{ initialDataTab: null, reportView: () => {}, reportDataTab }}>{dataView(fakeApi(VIEW()))}</AppPlaceContext.Provider>);
        expect(reportDataTab).toHaveBeenLastCalledWith('variables');
        await user.click(screen.getByRole('tab', { name: 'Measures' }));
        expect(reportDataTab).toHaveBeenLastCalledWith('measures');
        await user.click(screen.getByRole('tab', { name: 'Analysis' }));
        expect(reportDataTab).toHaveBeenLastCalledWith('analysis');
        expect(screen.getByRole('tab', { name: 'Analysis' })).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps business rules for the owner when the warehouse is off and hides owner tools from builders', async () => {
        const owner = fakeApi(VIEW({ available: { ok: false, code: 'warehouse_off', message: null } }));
        const page = renderWithClient(dataView(owner));
        await waitFor(() => expect(owner.overview).toHaveBeenCalled());
        expect(tabs()).toEqual(['Tables', 'Business rules', 'Measures', 'Analysis', 'Variables']);
        page.unmount();
        const builder = fakeApi(VIEW());
        renderWithClient(asBuilder(dataView(builder)));
        expect(tabs()).toEqual(['Tables', 'Measures', 'Analysis', 'Variables']);
        expect(builder.overview).not.toHaveBeenCalled();
    });

    it('without a query client only the tabs independent of the warehouse show', () => {
        render(dataView(fakeApi(VIEW())));
        expect(tabs()).toEqual(['Tables', 'Business rules', 'Measures', 'Analysis', 'Variables']);
    });
});

describe('durationText', () => {
    it('reads as people say it', () => {
        expect([durationText(null), durationText(850), durationText(12_000), durationText(185_000), durationText(7_440_000)]).toEqual(['', '850 ms', '12 s', '3 min 5 s', '2 h 4 min']);
    });
});
