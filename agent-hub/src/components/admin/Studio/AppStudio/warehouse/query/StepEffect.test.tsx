import userEvent from '@testing-library/user-event';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
    const onChange = vi.fn();
    renderWithClient(<StepEffect onChange={onChange} api={api} appId="app-1" tableId="tbl_mod001" steps={[FROM]} after={0} draft={draft} columns={COLUMNS} format={format} />);
    return { ...api, onChange };
}

describe('StepEffect', () => {
    it('shows the rows of each of the four answers of a merge before one is chosen', async () => {
        const api = render({ kind: 'join', table: 'tbl_raw002', on: [['email', 'mail']], cardinality: 'n:1', fields: null },
            { matched: 8214, leftOnly: 198, rightOnly: 26, outcomes: { all: 8412, matched: 8214, unmatched: 198, both: 8438 } });
        const choices = await screen.findByTestId('join-outcomes');
        expect(choices).toBeVisible();
        expect(screen.getByRole('radio', { name: 'All left rows' })).toHaveAccessibleDescription('8,412 rows');
        expect(screen.getByRole('radio', { name: 'All left rows' })).toBeChecked();
        expect(screen.getByRole('radio', { name: 'Matches only' })).toHaveAccessibleDescription('8,214 rows');
        await userEvent.setup().click(screen.getByRole('radio', { name: 'No match', description: '198 rows' }));
        expect(api.onChange).toHaveBeenCalledWith(expect.objectContaining({ rows: 'unmatched' }));
        expect(screen.getByRole('radio', { name: 'Both tables' })).toHaveAccessibleDescription('8,438 rows');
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
