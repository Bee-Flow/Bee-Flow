import { screen, waitFor, within } from '@testing-library/react';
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
    it('preserves the unfiltered relation index and only changes the columns currently shown', async () => {
        const { user, api, wizard, next } = openWizard((source) => {
            const relations = Array.from({ length: 16 }, (_, i) => ({ schema: 'sales', name: 'q' + i, view: false }));
            source.browseDatabase.mockResolvedValueOnce({ relations });
        });
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        await user.type(await wizard.findByLabelText('Find a schema, table or view'), 'q12');
        expect(wizard.queryByRole('option', { name: 'sales.q0' })).toBeNull();
        await user.selectOptions(wizard.getByLabelText('Table or view'), 'sales.q12');
        expect(await wizard.findByText('3 of 3 columns selected')).toBeInTheDocument();
        const search = wizard.getByLabelText('Find a column');
        await user.type(search, 'mail');
        await user.click(wizard.getByRole('button', { name: 'Deselect shown' }));
        expect(wizard.getByText('2 of 3 columns selected')).toBeInTheDocument();
        await user.clear(search);
        expect(wizard.getByRole('checkbox', { name: /Email/ })).not.toBeChecked();
        await user.click(wizard.getByRole('button', { name: 'Deselect shown' }));
        expect(next()).toBeDisabled();
        await user.type(search, 'OrderId');
        await user.click(wizard.getByRole('button', { name: 'Select shown' }));
        await user.click(next());
        await waitFor(() => expect(planned(api)[0]?.[2].connection).toMatchObject({ relation: 'q12', columns: ['OrderId'] }));
    });

    it('closing the connection editor forgets its fields and leaves the source wizard open', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        const add = await wizard.findByRole('button', { name: 'Connect a database' });
        await user.click(add);
        const form = within(await screen.findByRole('dialog', { name: 'Connect to PostgreSQL' }));
        await user.type(form.getByLabelText('Server'), 'old.example.test');
        await user.clear(form.getByLabelText('Port'));
        expect(form.getByRole('alert')).toHaveTextContent('between 1 and 65535');
        await user.click(form.getByRole('button', { name: 'Cancel' }));
        expect(api.saveDatabaseConnection).not.toHaveBeenCalled();
        await user.click(add);
        expect(await screen.findByLabelText('Server')).toHaveValue('');
        expect(screen.getByLabelText('Port')).toHaveValue(5432);
    });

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
        await user.click(wizard.getByRole('button', { name: 'Connect a database' }));
        const form = within(await screen.findByRole('dialog', { name: 'Connect to Firebird' }));
        expect(form.getByLabelText('Port')).toHaveValue(3050);
        expect(form.getByLabelText('Character set')).toHaveValue('UTF8');
        expect(form.queryByLabelText('Connection security')).toBeNull();
    });

    it('a PostgreSQL database is connected right in the wizard: the password is sent once and shown nowhere', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.click(await wizard.findByRole('button', { name: 'Connect a database' }));
        const form = within(await screen.findByRole('dialog', { name: 'Connect to PostgreSQL' }));
        const save = form.getByRole('button', { name: 'Save connection' });
        expect(save).toBeDisabled();
        await user.type(form.getByLabelText('Server'), 'db.example.com');
        await user.type(form.getByRole('textbox', { name: 'Database' }), 'orders');
        await user.type(form.getByLabelText('User name'), 'reader');
        await user.type(form.getByLabelText('Password'), 'sekret-pw-123');
        expect(form.getByLabelText('Password')).toHaveAttribute('type', 'password');
        await user.click(save);
        await waitFor(() => expect(api.saveDatabaseConnection).toHaveBeenCalledWith('app-1', expect.objectContaining({ host: 'db.example.com', database: 'orders', user: 'reader', password: 'sekret-pw-123', sslmode: 'require' })));
        await waitFor(() => expect(wizard.queryByLabelText('Password')).not.toBeInTheDocument());
        expect(document.body.textContent).not.toContain('sekret-pw-123');
    });

    it('can retry a throttled column list without re-entering the source or selecting another relation', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        await wizard.findByRole('option', { name: 'public.orders' });
        api.browseDatabase.mockRejectedValueOnce({ status: 429 });
        await user.selectOptions(wizard.getByLabelText('Table or view'), 'public.orders');
        expect(await wizard.findByText(/Too many requests/)).toBeInTheDocument();
        await user.click(wizard.getByRole('button', { name: 'Try again' }));
        expect(await wizard.findByRole('checkbox', { name: /OrderId/ })).toBeChecked();
        expect(wizard.getByLabelText('Table or view')).toHaveDisplayValue('public.orders');
    });

    it('checks a Firebird account without saving, invalidates the check on edits and refuses an unreachable address', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Kind of database'), 'Firebird');
        await user.click(wizard.getByRole('button', { name: 'Connect a database' }));
        const form = within(await screen.findByRole('dialog', { name: 'Connect to Firebird' }));
        await user.type(form.getByLabelText('Server'), 'warehouse.example.test');
        await user.type(form.getByRole('textbox', { name: 'Database' }), 'stock');
        await user.type(form.getByLabelText('User name'), 'reader');
        await user.type(form.getByLabelText('Password'), crypto.randomUUID());
        const save = form.getByRole('button', { name: 'Save connection' });
        await user.click(form.getByRole('button', { name: 'Test connection' }));
        expect(await form.findByText(/Tables and views found/)).toBeInTheDocument();
        expect(api.saveDatabaseConnection).not.toHaveBeenCalled();
        await user.type(form.getByLabelText('Server'), 'x');
        expect(form.queryByText(/Tables and views found/)).toBeNull();
        api.testDatabaseConnection.mockRejectedValueOnce(new Error('Unavailable'));
        await user.click(save);
        expect(await form.findByRole('alert')).toHaveTextContent('Unavailable');
        expect(api.saveDatabaseConnection).not.toHaveBeenCalled();
        await user.click(save);
        expect(api.testDatabaseConnection).toHaveBeenCalledTimes(3);
        expect(api.saveDatabaseConnection).toHaveBeenCalledTimes(1);
        const { engine, charset, sslmode, port } = api.saveDatabaseConnection.mock.calls[0][1];
        expect({ engine, charset, sslmode, port }).toEqual({ engine: 'firebird', charset: 'UTF8', sslmode: undefined, port: 3050 });
    });

    it('keeps unsuggested change columns available and drops the time zone on a numeric cursor', async () => {
        const { user, api, wizard, next } = openWizard(({ answers }) => {
            const extra = ['jan', 'feb', 'mar', 'apr', 'versie'].map((key) => ({ key, type: 'number', filled: 3, distinct: 2, keyCandidate: false, cursorCandidate: true }));
            answers.inspect = { ...answers.inspect, columns: [...answers.inspect.columns, ...extra], cursorCandidates: ['updated_at', 'jan', 'feb', 'mar', 'apr'] };
        });
        await user.click(wizard.getByRole('radio', { name: 'Database' }));
        await user.selectOptions(await wizard.findByLabelText('Saved connection'), 'Orders database');
        await user.selectOptions(await wizard.findByLabelText('Table or view'), 'public.orders');
        await wizard.findByRole('checkbox', { name: /OrderId/ });
        await user.click(next());
        await user.click(await wizard.findByText('Only what changed'));
        const choice = wizard.getByLabelText('Change column');
        await user.selectOptions(choice, 'updated_at');
        await user.type(wizard.getByPlaceholderText('Europe/Amsterdam'), 'Europe/Amsterdam');
        await user.selectOptions(choice, 'versie');
        expect(wizard.queryByPlaceholderText('Europe/Amsterdam')).toBeNull();
        await user.click(next());
        await user.click(next());
        await waitFor(() => expect(api.planSpy).toHaveBeenCalledTimes(2));
        expect(planned(api)[1][2].load?.cursor).toEqual({ field: 'versie', kind: 'number' });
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
