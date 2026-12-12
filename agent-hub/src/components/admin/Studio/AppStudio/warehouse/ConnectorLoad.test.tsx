import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import ConnectorEditor from '../bi/connectors/ConnectorEditor';
import type { Connector, IntegrationCatalog } from '../bi/connectors/connectorModel';
import ConnectorLoad from './ConnectorLoad';
import SourcesTab from './SourcesTab';
import { fakeApi, RUN, SOURCE, VIEW } from './warehouse.testkit';

/**
 * The connector form of a connector that loads into the app's data: it shows its load (what, where
 * to, how often, its last load) with a link to its source on the Sources tab, which opens with that
 * source; the offer to keep the connector in a table is only there for a connector without a load.
 */

const CATALOG: IntegrationCatalog = { failed: false, lookup: () => null, siblingsOf: () => [] };
const TABLES = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', fields: [] }];
const LOADING: Connector = {
    id: 'conn_orders', kind: 'rest', name: 'Orders', url: 'https://api.example.test/orders',
    load: { target: 'tbl_raw001', strategy: 'incremental', key: ['id'], schedule: { everyMinutes: 60 } },
};

function editor(connector: Connector) {
    renderWithClient(<ConnectorEditor connector={connector} onChange={() => {}} appId={null} tables={TABLES} catalog={CATALOG} />);
}

describe('ConnectorLoad', () => {
    it('a connector that loads shows its load in the form, and no offer to keep it in a table', () => {
        editor(LOADING);
        const load = screen.getByTestId('connector-load');
        expect(within(load).getByText('Loads into "Orders (raw)" · Only what changed · Every 60 min')).toBeInTheDocument();
        expect(screen.queryByText('Keep this in a table')).not.toBeInTheDocument();
    });

    it('a connector without a load still offers to keep it in a table', () => {
        const { load: _load, ...plain } = LOADING;
        editor(plain);
        expect(screen.queryByTestId('connector-load')).not.toBeInTheDocument();
        expect(screen.getByText('Keep this in a table')).toBeInTheDocument();
    });

    it('shows its state and last load from the Sources tab, and its link opens the Sources tab on that source', async () => {
        const user = userEvent.setup();
        const failed = RUN({ status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (404)', problem: { reason: 'address_not_found', key: 'studio_warehouse.problem.address_not_found', values: { status: 404 }, text: 'The source answered that this address does not exist. Check the address of the source.' } });
        const api = fakeApi(VIEW({ sources: [SOURCE({ lastRun: failed })] }));
        const onOpenSources = vi.fn();
        renderWithClient(<ConnectorLoad connector={LOADING} tables={TABLES} appId="app-1" api={api} onOpenSources={onOpenSources} />);
        expect(await screen.findByText('Loads on your behalf')).toBeInTheDocument();
        expect(screen.getByText(/this address does not exist/)).toBeInTheDocument();
        expect(screen.queryByText('connector_failed')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Open in Sources' }));
        expect(onOpenSources).toHaveBeenCalledOnce();
        // The Sources tab that opens next starts on that source, with its panel open.
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        await waitFor(() => expect(screen.getByTestId('source-panel')).toBeInTheDocument());
    });

    it('with changes that are not saved, its link asks first, because opening Sources closes the table designer', async () => {
        const user = userEvent.setup();
        const onOpenSources = vi.fn();
        renderWithClient(<ConnectorLoad connector={LOADING} tables={TABLES} appId="app-1" api={fakeApi(VIEW())} onOpenSources={onOpenSources} saved={false} />);
        await user.click(screen.getByRole('button', { name: 'Open in Sources' }));
        const ask = await screen.findByRole('dialog', { name: 'Open Sources without saving?' });
        await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
        expect(onOpenSources).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Open in Sources' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Open without saving' }));
        expect(onOpenSources).toHaveBeenCalledOnce();
    });

    it('a Sources tab that cannot load takes the request anyway: a later visit does not open that source', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW());
        renderWithClient(<ConnectorLoad connector={LOADING} tables={TABLES} appId="app-1" api={api} onOpenSources={() => {}} />);
        await user.click(screen.getByRole('button', { name: 'Open in Sources' }));
        const broken = { ...api, overview: vi.fn(async () => { throw new Error('offline'); }) };
        renderWithClient(<SourcesTab appId="app-2" api={broken} />);
        expect(await screen.findByText(/The sources could not be shown/)).toBeInTheDocument();
        renderWithClient(<SourcesTab appId="app-1" api={api} />);
        expect(await screen.findByTestId('warehouse-sources')).toBeInTheDocument();
        expect(screen.queryByTestId('source-panel')).not.toBeInTheDocument();
    });
});
