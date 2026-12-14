import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { CheckView } from '@/api/studioWarehouseModels';
import { LIST, TABLE, modelApi } from '../models/modelTables.testkit';
import QualityControl from './QualityControl';
import { qualityRule, ruleDraft } from './qualityRule';

const rule: CheckView = {
    kind: 'allowed_values', field: 'amount', fields: [], values: [0, 5, 10], name: null,
    severity: 'warn', table: null, toField: null, min: null, max: null, expr: null,
};

async function open(checkList: CheckView[] = [], changed = false) {
    const view = LIST();
    const api = modelApi(view);
    const user = userEvent.setup();
    const show = (version: number) => <QualityControl api={api} appId="one" table={TABLE({ checkList })} inputs={view.rawTables}
        name={String} format={String} disabled={false} changed={changed} version={version} />;
    const { rerender } = renderWithClient(show(5));
    const click = (name: string) => user.click(screen.getByRole('button', { name }));
    await click('Quality checks');
    return { api, click, user, concurrentEdit: () => rerender(show(6)) };
}

describe('model quality checks', () => {
    it('can try a blocking rule before saving it and clears the result on a field change', async () => {
        const { api, user, click } = await open();
        await click('Add check');
        await user.selectOptions(screen.getByLabelText('Rule'), 'row_count');
        expect(screen.getByRole('button', { name: 'Save check' })).toBeDisabled();
        const min = screen.getByLabelText('Minimum rows');
        await user.type(min, '8');
        await user.click(screen.getByLabelText(/Keep the current/));
        await click('Test on current data');
        const check = { kind: 'row_count', min: 8, severity: 'block' };
        expect(await screen.findByText('The current row count is outside the range.')).toBeVisible();
        expect(api.check).toHaveBeenCalledWith('one', 'tbl_mod001', { expectedVersion: 5, action: 'review', check });
        await user.clear(min);
        await user.type(min, '5');
        expect(screen.queryByText(/outside the range/)).toBeNull();
        await click('Save check');
        await waitFor(() => expect(api.check).toHaveBeenLastCalledWith('one', 'tbl_mod001', { expectedVersion: 5, action: 'add', check: { ...check, min: 5 } }));
    });

    it('preserves typed allowed values when naming a rule', async () => {
        const { user, click, api } = await open([rule]);
        await click('Edit check');
        await user.type(screen.getByLabelText(/Rule name/), 'Price bands');
        await click('Save check');
        await waitFor(() => expect(api.check).toHaveBeenCalledWith('one', 'tbl_mod001', {
            expectedVersion: 5, index: 0, action: 'edit',
            check: { kind: 'allowed_values', severity: 'warn', name: 'Price bands', field: 'amount', values: [0, 5, 10] },
        }));
    });

    it('asks before removing the right rule and leaves a grain check to the shape editor', async () => {
        const { click, api } = await open([{ ...rule, kind: 'grain', fields: ['email'] }, rule]);
        await click('Remove check');
        expect(api.check).not.toHaveBeenCalled();
        await click('Cancel');
        await click('Remove check');
        await click('Remove check');
        await waitFor(() => expect(api.check).toHaveBeenCalledWith('one', 'tbl_mod001', { expectedVersion: 5, action: 'remove', index: 1 }));
    });

    it('does not save over a changed model', async () => {
        const { click, api, concurrentEdit } = await open([rule]);
        await click('Edit check');
        concurrentEdit();
        expect(await screen.findByRole('alert')).toHaveTextContent('The data model changed');
        expect(screen.getByRole('button', { name: 'Save check' })).toBeDisabled();
        expect(api.check).not.toHaveBeenCalled();
    });

    it('shows the published checks while drafting without exposing changes to them', async () => {
        await open([rule], true);
        expect(screen.getByRole('button', { name: 'Add check' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Edit check' })).toBeNull();
        expect(screen.getByText('amount is one of 0, 5, 10')).toBeVisible();
    });

    it('resolves a reference by key and validates bounds and selections', () => {
        const target = { ...LIST().rawTables[1], key: 'city_list' };
        const draft = ruleDraft(TABLE(), [target], { ...rule, kind: 'relationship', field: 'email', table: 'city_list' });
        expect(qualityRule(draft)).toMatchObject({ table: target.id, field: 'email', toField: 'email' });
        expect(qualityRule({ ...draft, kind: 'row_count', min: '10', max: '5' })).toBeNull();
        expect(qualityRule({ ...draft, kind: 'row_count', max: '0' })).toMatchObject({ max: 0 });
        expect(qualityRule({ ...draft, kind: 'unique', fields: [] })).toBeNull();
        expect(qualityRule({ ...draft, kind: 'not_null' })).toEqual({ kind: 'not_null', field: 'email', severity: 'warn' });
        expect(qualityRule({ ...draft, kind: 'expression', expr: ' amount > 0 ' })).toMatchObject({ expr: 'amount > 0' });
    });
});
