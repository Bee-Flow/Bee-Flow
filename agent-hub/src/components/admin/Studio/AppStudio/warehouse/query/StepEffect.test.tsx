import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { LIST, modelApi } from '../models/modelTables.testkit';
import StepEffect from './StepEffect';

/**
 * What the server counts of a step before it is added: the rows of each answer of a merge, and the
 * values a retype cannot read. Other steps show nothing.
 */

const FROM: RecipeStep = { from: 'tbl_raw001' };
const COLUMNS: RecipeColumn[] = [{ key: 'email', type: 'text', reads: [], how: 'pass' }, { key: 'amount_txt', type: 'text', reads: [], how: 'pass' }];
const format = (n: number) => n.toLocaleString('en');

function render(draft: Parameters<typeof StepEffect>[0]['draft'], effect: Record<string, unknown>) {
    const api = modelApi(LIST());
    api.measure.mockResolvedValue({ cap: 100000, steps: [{ index: 0, rows: 8412, capped: false, problem: null }, { index: 1, rows: 8412, capped: false, problem: null, effect }] });
    renderWithClient(<StepEffect api={api} appId="app-1" tableId="tbl_mod001" steps={[FROM]} after={0} draft={draft} columns={COLUMNS} format={format} />);
    return api;
}

describe('StepEffect', () => {
    it('shows the rows of each of the four answers of a merge before one is chosen', async () => {
        const api = render({ kind: 'join', table: 'tbl_raw002', on: [['email', 'mail']], cardinality: 'n:1', fields: null },
            { matched: 8214, leftOnly: 198, rightOnly: 26, outcomes: { all: 8412, matched: 8214, unmatched: 198, both: 8438 } });
        expect(await screen.findByText('All rows here; a row without a match gets empty columns: 8,412 rows')).toBeInTheDocument();
        expect(screen.getByText('Only the rows here with a match: 8,214 rows')).toBeInTheDocument();
        expect(screen.getByText('Only the rows here without a match (the list to repair): 198 rows')).toBeInTheDocument();
        expect(screen.getByText('All rows here and all rows there: 8,438 rows')).toBeInTheDocument();
        expect(api.measure).toHaveBeenCalledWith('app-1', { tableId: 'tbl_mod001', steps: [FROM, { join: { table: 'tbl_raw002', on: [['email', 'mail']], cardinality: 'n:1' } }] });
    });

    it('says how many values of a column cannot be read, and that they become empty', async () => {
        render({ kind: 'retype', items: [{ column: 'amount_txt', to: 'number', decimal: ',', order: 'dmy' }] }, { unreadable: { amount_txt: 14 } });
        expect(await screen.findByText('14 values of amount_txt cannot be read and become empty.')).toBeInTheDocument();
    });

    it('shows nothing for another kind of step', () => {
        const api = render({ kind: 'keep', columns: ['email'] }, {});
        expect(screen.queryByRole('status')).toBeNull();
        expect(api.measure).not.toHaveBeenCalled();
    });
});
