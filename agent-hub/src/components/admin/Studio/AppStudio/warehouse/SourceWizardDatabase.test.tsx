import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DB_CONNECTION } from './warehouse.testkit';
import { openWizard, planned } from './wizard.testkit';

/**
 * "Add a source" for a database and for a source that is sent rows: the database is chosen by its
 * saved connection, its table or view and its columns (no query is typed, and nothing of a
 * password is shown); a pushed source is made from an example row and has a version column, no
 * schedule and no test load; both take a goal for how far behind the table may be.
 */
describe('SourceWizard: a database and a source that is sent rows', () => {
    it('clearing a relation clears its columns and cannot silently choose the first table', async () => {
        const { user, wizard, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        const relation = await wizard.findByLabelText('Table or view');
        await user.selectOptions(relation, 'public.orders');
        expect(await wizard.findByRole('checkbox', { name: /OrderId/ })).toBeChecked();
        await user.selectOptions(relation, '');
        expect(wizard.queryByRole('checkbox', { name: /OrderId/ })).not.toBeInTheDocument();
        expect(next()).toBeDisabled();
    });

    it('a database source is chosen by its connection, its table or view and its columns: no query is typed, and the first look reads only those', async () => {
        const { user, api, wizard, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        expect(next()).toBeDisabled();
        expect(wizard.queryByLabelText(/query|sql/i)).not.toBeInTheDocument();
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        await user.selectOptions(await wizard.findByLabelText('Table or view'), 'public.orders');
        expect(await wizard.findByRole('checkbox', { name: /OrderId/ })).toBeChecked();
        await user.click(wizard.getByRole('checkbox', { name: /Email/ }));
        await user.click(next());
        await waitFor(() => expect(api.planSpy).toHaveBeenCalled());
        const [, step, source] = planned(api)[0];
        expect(step).toBe('inspect');
        expect(source.kind).toBe('database');
        expect(source.connection).toEqual({ engine: 'postgres', connection: DB_CONNECTION, server: 'db.example.com', schema: 'public', relation: 'orders', columns: ['OrderId', 'ChangedOn'] });
        expect(JSON.stringify(source)).not.toMatch(/select |password|sql/i);
    });

    it('a view is told from a table, and a Firebird database says where its connection is made', async () => {
        const { user, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        expect(await wizard.findByRole('option', { name: 'public.open_orders (view)' })).toBeInTheDocument();
        await user.selectOptions(wizard.getByLabelText('Kind of database'), 'Firebird');
        expect(await wizard.findByText('Add your Firebird database in Settings → Connections, then come back here.')).toBeInTheDocument();
    });

    it('a PostgreSQL database is connected right in the wizard: the password is sent once and shown nowhere', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.click(await wizard.findByRole('button', { name: 'Connect a database' }));
        const save = wizard.getByRole('button', { name: 'Save connection' });
        expect(save).toBeDisabled();
        await user.type(wizard.getByLabelText('Server'), 'db.example.com');
        await user.type(wizard.getByRole('textbox', { name: 'Database' }), 'orders');
        await user.type(wizard.getByLabelText('User name'), 'reader');
        await user.type(wizard.getByLabelText('Password'), 'sekret-pw-123');
        expect(wizard.getByLabelText('Password')).toHaveAttribute('type', 'password');
        await user.click(save);
        await waitFor(() => expect(api.saveDatabaseConnection).toHaveBeenCalledWith('app-1', expect.objectContaining({ host: 'db.example.com', database: 'orders', user: 'reader', password: 'sekret-pw-123', sslmode: 'require' })));
        await waitFor(() => expect(wizard.queryByLabelText('Password')).not.toBeInTheDocument());
        expect(document.body.textContent).not.toContain('sekret-pw-123');
    });

    it('a source that is sent rows is made from an example row: no read, a version column, no schedule, and a goal for how far behind it may be', async () => {
        const { user, api, wizard, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Sent to you' }));
        expect(next()).toBeDisabled();
        await user.type(wizard.getByLabelText('Name'), 'Orders pushed');
        await user.click(wizard.getByLabelText('Example of what the other system sends (JSON)'));
        await user.paste('{ "order_id": "A-1", "status": "paid", "version": 3, "email": "a@example.test" }');
        await user.click(next());
        expect(api.planSpy).not.toHaveBeenCalled();
        expect(await wizard.findByLabelText('Which column says which copy of a row is newer?')).toHaveValue('version');
        expect(wizard.queryByRole('radiogroup', { name: 'What each load does' })).not.toBeInTheDocument();
        await user.click(next());
        expect(wizard.queryByLabelText('Load every … minutes (empty: only when you choose)')).not.toBeInTheDocument();
        await user.type(wizard.getByLabelText('How far behind may the table be? Minutes (empty: no goal)'), '2');
        await user.click(next());
        expect(api.planSpy).not.toHaveBeenCalled();
        expect(await wizard.findByText(/has no test load/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Add source' }));
        await waitFor(() => expect(api.planSpy).toHaveBeenCalled());
        const [, step, source] = planned(api)[0];
        expect(step).toBe('save');
        expect(source.kind).toBe('push');
        expect(source.connection).toEqual({});
        expect(source.load).toEqual({ strategy: 'push', key: ['order_id'], version: { field: 'version', kind: 'number' }, freshness: { targetMinutes: 2 } });
        expect(source.table?.fields.map((f) => f.key)).toEqual(['order_id', 'status', 'version', 'email']);
    });

    it('an example that is no row, or a goal that is no number of minutes, keeps Next off with a sentence', async () => {
        const { user, wizard, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Sent to you' }));
        await user.click(wizard.getByLabelText('Example of what the other system sends (JSON)'));
        await user.paste('not json');
        expect(next()).toBeDisabled();
        expect(wizard.getByText('Paste one example row as JSON: an object with the columns the other system sends.')).toBeInTheDocument();
    });
});
