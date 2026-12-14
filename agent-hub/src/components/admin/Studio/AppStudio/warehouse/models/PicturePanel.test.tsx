import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { TimeApi } from '@/api/studioWarehouseTime';
import HistoryToggle from '../query/HistoryToggle';
import BridgeToggle from './BridgeToggle';
import PicturePanel from './PicturePanel';
import { LIST, modelApi, TABLE, THINGS } from './modelTables.testkit';

/**
 * The Pictures panel sets up a picture in time of the table (every month unless chosen) and says so
 * on a table that is itself one; the switch of a table in between shows only with two links. Switching
 * off the last column that keeps history says beforehand that the history kept so far is removed.
 */

const timeOf = (): TimeApi => ({
    setHistory: vi.fn(async () => ({ tableId: 'tbl_mod001', jobId: '1' })),
    makePicture: vi.fn(async () => ({ tableId: 'tbl_pic001', jobId: '2' })),
    setBridge: vi.fn(async () => ({ tableId: 'tbl_pair' })),
});

describe('PicturePanel', () => {
    it('keeps a picture of the table every chosen period', async () => {
        const time = timeOf();
        renderWithClient(<PicturePanel appId="app-1" table={TABLE()} time={time} />);
        await userEvent.selectOptions(screen.getByLabelText('Keep a picture'), 'week');
        await userEvent.click(screen.getByRole('button', { name: 'Keep pictures' }));
        expect(time.makePicture).toHaveBeenCalledWith('app-1', 'tbl_mod001', { every: 'week' });
    });

    it('on a picture in time, says how it keeps its periods', () => {
        renderWithClient(<PicturePanel appId="app-1" table={TABLE({ steps: [{ kind: 'from', body: 'x' }, { kind: 'picture', body: { every: 'month' } }] })} time={timeOf()} />);
        expect(screen.getByText(/This table keeps a picture every month/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Keep pictures' })).toBeNull();
    });
});

describe('BridgeToggle', () => {
    const pairs = TABLE({ id: 'tbl_pair', fields: [{ key: 'customer', name: 'Customer', type: 'relation', link: { table: 'tbl_c', on: 'code' } }, { key: 'segment', name: 'Segment', type: 'relation', link: { table: 'tbl_s', on: 'code' } }] });
    const view = LIST({ tables: [pairs, TABLE({ id: 'tbl_c', name: 'Customers' }), TABLE({ id: 'tbl_s', name: 'Segments' })] });

    it('switches a table with two links into a table in between', async () => {
        const time = timeOf();
        renderWithClient(<BridgeToggle appId="app-1" view={view} table={pairs} time={time} />);
        await userEvent.click(screen.getByRole('switch', { name: 'One of Customers can be in several of Segments' }));
        expect(time.setBridge).toHaveBeenCalledWith('app-1', 'tbl_pair', true);
    });

    it('is not there for a table without two links', () => {
        renderWithClient(<BridgeToggle appId="app-1" view={view} table={TABLE()} time={timeOf()} />);
        expect(screen.queryByTestId('bridge-toggle')).toBeNull();
    });
});

describe('HistoryToggle', () => {
    const toggle = (history: { columns: string[]; changedOn: null }) => renderWithClient(
        <HistoryToggle api={modelApi(LIST({ tables: [THINGS({ history })] }))} appId="app-1" tableId="tbl_mod001" column="region" time={timeOf()} />,
    );

    it('says that switching off the last column removes the history kept so far', async () => {
        toggle({ columns: ['region'], changedOn: null });
        expect(await screen.findByTestId('history-off-removes')).toHaveTextContent('switching this off removes the history kept so far');
    });

    it('says nothing of removal while another column still keeps history', async () => {
        toggle({ columns: ['region', 'since'], changedOn: null });
        await screen.findByTestId('history-toggle');
        expect(screen.queryByTestId('history-off-removes')).toBeNull();
    });
});
