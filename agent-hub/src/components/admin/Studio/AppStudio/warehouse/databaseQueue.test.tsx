import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { advanceDatabase, updateDatabase } from './databaseQueue';
import { chooseSource, initialWizard, sourceArgs, type WizardState } from './sourceWizardModel';
import { openWizard, planned } from './wizard.testkit';

function dbState(): WizardState {
    const base = initialWizard();
    return {
        ...base, kind: 'database', name: 'Orders', tableKey: 'old_raw', key: ['order'], cursor: 'modified',
        strategy: 'full', reconcile: true, everyMinutes: '60', freshnessMinutes: '90',
        database: { ...base.database, connection: 'sales', server: 'db.example.com', schema: 'sales', relation: 'orders', columns: ['order'] },
        pendingTables: [{ schema: 'crm', relation: 'customers' }, { schema: 'finance', relation: 'customers' }],
    };
}

describe('Review multiple tables in a connection', () => {
    it('sends one table at a time and starts a fresh mapping before the next inspection', () => {
        const state = dbState();
        expect(JSON.stringify(sourceArgs(state, true))).not.toContain('customers');
        const next = advanceDatabase(state)!;
        expect(next).toMatchObject({
            name: 'crm.customers', key: [], tableKey: '', cursor: '', everyMinutes: '', reconcile: false, freshnessMinutes: '',
            database: { engine: 'postgres', connection: 'sales', server: 'db.example.com', schema: 'crm', relation: 'customers', columns: [] },
        });
        expect(advanceDatabase(next)?.name).toBe('finance.customers');
        expect(advanceDatabase(advanceDatabase(next)!)).toBeNull();
    });

    it('keeps schemas distinct and removes previous selections on a change of origin', () => {
        const old = dbState();
        expect(updateDatabase(old, old.pendingTables[0])).toMatchObject({
            pendingTables: [old.pendingTables[1]], key: [], tableKey: '', reconcile: false, name: 'Orders',
        });
        expect(updateDatabase(old, { connection: 'other' }).pendingTables).toEqual([]);
        expect(chooseSource(old, 'file').pendingTables).toEqual([]);
    });

    it('keeps the first reviewed draft on cancel, without reading rows from the next table', async () => {
        const { wizard, user, api, onSaved, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        await user.selectOptions(await wizard.findByLabelText('Table or view'), 'public.orders');
        expect(wizard.getByLabelText('Name')).toHaveValue('orders');
        await user.click(await wizard.findByText('Add more tables from this connection'));
        await user.click(wizard.getByRole('checkbox', { name: 'public.open_orders (view)' }));
        expect(wizard.getByText('Table 1 of 2 · orders')).toBeInTheDocument();
        await user.click(next());
        await wizard.findByText('Use order_id');
        await user.click(next());
        await user.click(next());
        const save = await screen.findByRole('button', { name: 'Save and review next table' });
        await user.click(save);
        await wizard.findByText('Table 2 of 2 · open_orders');
        expect(wizard.getByLabelText('Name')).toHaveValue('open_orders');
        expect(wizard.getByLabelText('Table or view')).toHaveDisplayValue('public.open_orders (view)');
        expect(onSaved).not.toHaveBeenCalled();
        expect(planned(api).map(([, action]) => action)).toEqual(['inspect', 'trial', 'save']);
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(await screen.findByText(/saved drafts stay/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Stop' }));
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith(api.answers.save.source.id));
        expect(api.planSpy).toHaveBeenCalledTimes(3);
    });
});
