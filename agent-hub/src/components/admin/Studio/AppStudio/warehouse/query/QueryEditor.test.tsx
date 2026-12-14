import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { act } from '@testing-library/react';
import type { QuarantineView, RecipeStep } from '@/api/studioWarehouseModels';
import { publishColumnProposal, resetColumnProposals } from '@/hooks/appBuilderStream/columnProposals';
import { EditorChromeContext } from '../../editor/EditorChromeContext';
import { CHECK, LIST, PROFILE, QUARANTINE, SUGGESTIONS, TABLE, chooseStep, modelApi } from '../models/modelTables.testkit';
import QueryEditor from './QueryEditor';

/**
 * The query editor of a model table: steps as sentences with the rows each leaves, each of the seven
 * kinds of step added from a list of plain choices (and the ones that cannot run yet kept, with the
 * server's own words), a step changed, the profile above each column, the rows that did not fit,
 * and the one AI button that hands the chosen step to the builder chat.
 */

const FROM: RecipeStep = { from: 'tbl_raw001' };
const FILTER: RecipeStep = { filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } };

function open(steps: RecipeStep[] = [FROM], over: { api?: ReturnType<typeof modelApi>; table?: Parameters<typeof TABLE>[0]; queryAi?: boolean } = {}) {
    const view = LIST({ queryAi: over.queryAi ?? false });
    const api = over.api ?? modelApi(view);
    const table = TABLE({ steps: steps.map((s) => ({ kind: Object.keys(s)[0], body: s[Object.keys(s)[0]] })), ...over.table });
    const askAi = vi.fn();
    const { unmount } = renderWithClient(
        <EditorChromeContext.Provider value={{ askAi }}>
            <QueryEditor api={api} appId="app-1" view={view} table={table} />
        </EditorChromeContext.Provider>,
    );
    return { api, askAi, unmount, user: userEvent.setup() };
}

/** Add a step of a kind by its plain choice, fill the form with `fill`, and add it. */
async function addStep(user: ReturnType<typeof userEvent.setup>, choice: string, fill: (form: HTMLElement) => Promise<void>) {
    await chooseStep(user, choice);
    const form = await screen.findByTestId('step-settings');
    await fill(form);
    await user.click(within(form).getByRole('button', { name: 'Add this step' }));
}

// A draft is kept in the tab's session storage: every test starts without one.
beforeEach(() => sessionStorage.clear());

/** Publish the draft: the summary first, then its "Publish". */
async function publish(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Publish changes' }));
    const summary = await screen.findByTestId('publish-summary');
    await user.click(within(summary).getByRole('button', { name: 'Publish' }));
}

describe('QueryEditor', () => {
    it('can select several preview values without publishing or suggesting personal values', async () => {
        const { user, api } = open();
        await screen.findByText('1 to 5');
        const email = screen.getByRole('button', { name: 'Sort or filter email' });
        await user.click(email);
        const hidden = within(screen.getByRole('dialog'));
        expect(hidden.queryByRole('checkbox')).not.toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(email).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Sort or filter amount' }));
        const options = within(screen.getByRole('dialog'));
        await user.click(await options.findByRole('checkbox', { name: '5' }));
        await user.click(options.getByRole('checkbox', { name: '1' }));
        await user.click(options.getByRole('button', { name: 'Add filter (2 selected)' }));
        const filter = { filter: { match: 'any', filters: [{ field: 'amount', op: 'eq', value: 1 }, { field: 'amount', op: 'eq', value: 5 }] } };
        await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ steps: [FROM, filter] })));
        expect(api.setRecipe).not.toHaveBeenCalled();
    });

    it('sorts the chosen column directly and opens a manual condition on that same column', async () => {
        const { user, api } = open();
        const trigger = () => screen.findByRole('button', { name: 'Sort or filter amount' });
        await user.click(await trigger());
        await user.click(screen.getByRole('button', { name: 'Descending' }));
        await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('app-1', expect.objectContaining({
            steps: [FROM, { sort: [{ column: 'amount', desc: true }] }],
        })));
        await user.click(await trigger());
        await user.click(screen.getByRole('button', { name: 'Filter by condition…' }));
        expect(within(await screen.findByTestId('step-settings')).getByLabelText('Column')).toHaveValue('amount');
    });

    it('starts on the clicked column and undoes and redoes a filter without publishing', async () => {
        const { user, api } = open();
        const grid = await screen.findByTestId('preview-grid');
        await user.click(within(grid).getByRole('button', { name: 'amount' }));
        const panel = within(await screen.findByTestId('column-detail'));
        await user.click(panel.getByRole('button', { name: 'Filter' }));
        const form = within(await screen.findByTestId('step-settings'));
        expect(form.getByLabelText('Column')).toHaveValue('amount');
        await user.selectOptions(form.getByLabelText('Condition'), 'gte');
        await user.type(form.getByLabelText('Value'), '3');
        await user.click(form.getByRole('button', { name: 'Add this step' }));
        const phrase = 'Keep the rows where amount is at least 3';
        expect(await screen.findByText(phrase)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Undo step change' }));
        expect(screen.queryByText(phrase)).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Redo step change' }));
        expect(await screen.findByText(phrase)).toBeInTheDocument();
        expect(api.setRecipe).not.toHaveBeenCalled();
    });

    it('turns the cleanup of a text column into an editable, reviewable formula', async () => {
        const { user, api } = open();
        const grid = await screen.findByTestId('preview-grid');
        await user.click(within(grid).getByRole('button', { name: 'email' }));
        await user.click(screen.getByRole('button', { name: 'Trim whitespace' }));
        const form = within(await screen.findByTestId('step-settings'));
        expect(form.getByDisplayValue('trim(email)')).toBeInTheDocument();
        expect(form.getByDisplayValue('email_trim')).toBeInTheDocument();
        expect(api.setRecipe).not.toHaveBeenCalled();
    });

    it('shows the steps as sentences with the rows each leaves, in the session language', async () => {
        const { api } = open([FROM, FILTER]);
        expect(await screen.findByText('Start with Contacts (raw)')).toBeInTheDocument();
        expect(screen.getByText('Keep the rows where amount is at least 3')).toBeInTheDocument();
        await waitFor(() => expect(screen.getAllByTestId('step-rows').map((e) => e.textContent)).toEqual(['2 rows', '1 rows']));
        expect(api.measure).toHaveBeenCalledWith('app-1', { tableId: 'tbl_mod001', steps: [FROM, FILTER] });
    });

    it('says "more than" for a count that was cut, and the server\'s own words for a step a guard stopped', async () => {
        const api = modelApi(LIST());
        api.measure.mockResolvedValue({ cap: 1000, steps: [{ index: 0, rows: 1000, capped: true, problem: null }, { index: 1, rows: null, capped: false, problem: 'A step joins rows of "cities_raw" on keys that more than one of its rows hold. Join on keys that are unique there.' }] });
        open([FROM, { group: { by: ['email'], aggregates: {} } }], { api });
        expect(await screen.findByText('more than 1,000 rows')).toBeInTheDocument();
        expect(await screen.findByText('Cannot run')).toBeInTheDocument();
        expect(screen.getByText(/Join on keys that are unique there/)).toBeInTheDocument();
        expect(screen.getByText('Group by email')).toBeInTheDocument();
    });

    it('before steps that drop a field in use are saved, it lists what breaks; saving anyway sends the confirmation', async () => {
        const api = modelApi(LIST());
        const refusal = Object.assign(new Error('in use'), { body: { code: 'model_fields_in_use', details: { impact: [{ kind: 'screen', screenId: 's1', name: 'Dashboard' }] } } });
        api.setRecipe.mockRejectedValueOnce(refusal);
        const { user } = open([FROM, FILTER], { api });
        await user.click(await screen.findAllByRole('button', { name: 'Remove this step' }).then((b) => b[b.length - 1]));
        await publish(user);
        expect(await screen.findByText(/The screen "Dashboard" shows it/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Save anyway' }));
        await waitFor(() => expect(api.setRecipe).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', [FROM], { confirm: true, publish: true }));
    });

    it('names another model table as the start of the steps, and offers it to a join', async () => {
        const base = LIST();
        const view = { ...base, tables: [...base.tables, TABLE({ id: 'tbl_mod002', name: 'Orders' })] };
        const table = TABLE({ steps: [{ kind: 'from', body: 'tbl_mod002' }] });
        renderWithClient(
            <EditorChromeContext.Provider value={{ askAi: vi.fn() }}>
                <QueryEditor api={modelApi(view)} appId="app-1" view={view} table={table} />
            </EditorChromeContext.Provider>,
        );
        expect(await screen.findByText('Start with Orders')).toBeInTheDocument();
        const user = userEvent.setup();
        await chooseStep(user, 'Add columns from another table');
        expect(within(await screen.findByTestId('step-settings')).getByRole('option', { name: 'Orders' })).toBeInTheDocument();
    });

    it('adds a filter, a column, a join, a group, a union and a dedupe from the list of choices', async () => {
        const { user, api } = open();
        await addStep(user, 'Keep only some rows', async (f) => {
            await user.selectOptions(within(f).getByLabelText('Column'), 'amount');
            await user.selectOptions(within(f).getByLabelText('Condition'), 'gte');
            await user.type(within(f).getByLabelText('Value'), '3');
        });
        await addStep(user, 'Add a column from a formula', async (f) => {
            await user.type(within(f).getByLabelText('Name of the new column'), 'Twice');
            await user.type(within(f).getByLabelText('Formula'), 'amount * 2');
        });
        await addStep(user, 'Add columns from another table', async (f) => {
            await user.selectOptions(within(f).getByLabelText('Add columns from'), 'tbl_raw002');
            await user.selectOptions(within(f).getByLabelText('Column here'), 'email');
            await user.selectOptions(within(f).getByLabelText('Matches this column there'), 'email');
            expect(within(f).queryByRole('checkbox', { name: 'email' })).toBeNull();
            expect(within(f).getByRole('checkbox', { name: 'city' })).toBeChecked();
            expect(within(f).getByRole('radio', { name: /All left rows/ })).toBeChecked();
        });
        await addStep(user, 'Group the rows and add up', async (f) => {
            await user.type(within(f).getByLabelText('Name of the figure'), 'Total');
            await user.selectOptions(within(f).getByLabelText('Calculate'), 'sum');
            await user.selectOptions(within(f).getByLabelText('Of this column'), 'amount');
        });
        await addStep(user, 'Add the rows of another table', async (f) => {
            await user.selectOptions(within(f).getByLabelText('Add the rows of'), 'tbl_raw002');
        });
        await addStep(user, 'Keep the newest row per key', async (f) => {
            await user.selectOptions(within(f).getByLabelText('The one with the latest'), 'amount');
        });
        await publish(user);
        await waitFor(() => expect(api.setRecipe).toHaveBeenCalledTimes(1));
        const saved = api.setRecipe.mock.calls[0][2];
        expect(saved).toEqual([
            FROM, FILTER,
            { derive: { twice: 'amount * 2' } },
            { join: { table: 'tbl_raw002', on: [['email', 'email']], cardinality: 'n:1', fields: ['city'] } },
            { group: { by: ['email'], aggregates: { total: 'sum(amount)' } } },
            { union: { table: 'tbl_raw002' } },
            { dedupe: { by: ['email'], latest: 'amount' } },
        ]);
        expect(screen.getByText('Add the columns of Cities (raw), matching email with email')).toBeInTheDocument();
        expect(screen.getByText('Group by email: total of amount as total')).toBeInTheDocument();
        expect(screen.getByText('Keep one row per email: the one with the latest amount')).toBeInTheDocument();
    });

    it('shows the menu of steps as six groups first, and a group\'s steps when it is opened', async () => {
        const { user } = open();
        const menu = await screen.findByTestId('step-menu');
        expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rows', 'Columns', 'Combine', 'Reshape', 'Over rows', 'Model']);
        await user.click(within(menu).getByRole('button', { name: 'Reshape' }));
        expect(within(menu).getByRole('button', { name: 'Reshape' })).toHaveAttribute('aria-expanded', 'true');
        const reshape = within(menu).getByRole('group', { name: 'Reshape' });
        expect(within(reshape).getAllByRole('button').map((b) => b.textContent)).toEqual(['Group the rows and add up', 'Turn month columns into rows', 'Turn values into columns']);
        await user.click(within(menu).getByRole('button', { name: 'Model' }));
        expect(within(menu).queryByRole('group', { name: 'Reshape' })).toBeNull();
        expect(within(menu).getByText(/Split a part into its own table/)).toBeInTheDocument();
    });

    it('turns the values of a column into columns: the values offered from the preview, named, and the step as a sentence', async () => {
        const api = modelApi(LIST());
        api.preview.mockResolvedValue({
            columns: [{ key: 'region', type: 'text', reads: [], how: 'pass' }, { key: 'quarter', type: 'text', reads: [], how: 'pass' }, { key: 'amount', type: 'number', reads: [], how: 'pass' }],
            rows: [{ region: 'north', quarter: 'Q1', amount: 10 }, { region: 'north', quarter: 'Q2', amount: 5 }, { region: 'south', quarter: 'Q1', amount: 3 }], errors: [], truncated: false,
        });
        const { user } = open([FROM], { api });
        await screen.findByTestId('preview-grid');
        await addStep(user, 'Turn values into columns', async (f) => {
            await user.selectOptions(within(f).getByLabelText('Column whose values become columns'), 'quarter');
            await user.click(within(f).getByRole('checkbox', { name: 'region' }));
            const values = within(f).getByTestId('pivot-values');
            expect(within(values).getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual(['Q1', 'Q2']);
            await user.click(within(values).getByRole('checkbox', { name: 'Q1' }));
            await user.click(within(values).getByRole('checkbox', { name: 'Q2' }));
            const name = within(f).getByLabelText('Name of the column for Q2');
            await user.clear(name);
            await user.type(name, 'Second quarter');
        });
        expect(await screen.findByText('Turn the values of quarter into the columns q1, second_quarter: total of amount, one row per region')).toBeInTheDocument();
        await publish(user);
        await waitFor(() => expect(api.setRecipe).toHaveBeenCalledTimes(1));
        expect(api.setRecipe.mock.calls[0][2]).toEqual([FROM, { pivot: { by: ['region'], column: 'quarter', value: 'amount', fn: 'sum', columns: [{ value: 'Q1', name: 'q1' }, { value: 'Q2', name: 'second_quarter' }] } }]);
    });

    it('changes a step in its form, keeps the step before it as the columns to build on, and holds a step it cannot show', async () => {
        const { user, api } = open([FROM, FILTER, { filter: { any: [{ field: 'amount', op: 'gt', value: 1 }] } }]);
        const list = await screen.findByTestId('step-list');
        const changes = within(list).getAllByRole('button', { name: 'Change' });
        expect(changes[1]).toBeDisabled();
        expect(screen.getByText(/too detailed for this form/)).toBeInTheDocument();
        await user.click(changes[0]);
        const form = await screen.findByTestId('step-settings');
        await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ upTo: 0 })));
        const value = within(form).getByLabelText('Value');
        await user.clear(value);
        await user.type(value, '4');
        await user.click(within(form).getByRole('button', { name: 'Apply the change' }));
        expect(await screen.findByText('Keep the rows where amount is at least 4')).toBeInTheDocument();
        expect(screen.getByTestId('draft-status').textContent).toMatch(/^Draft · 1 changed/);
    });

    it('moves and removes a step, and undoes it', async () => {
        const { user } = open([FROM, FILTER, { derive: { twice: 'amount * 2' } }]);
        await user.click((await screen.findAllByRole('button', { name: 'Move up' })).find((b) => !(b as HTMLButtonElement).disabled) as HTMLElement);
        const order = () => within(screen.getByTestId('step-list')).getAllByRole('listitem').map((li) => li.textContent ?? '');
        expect(order()[1]).toMatch(/New column twice/);
        await user.click(screen.getAllByRole('button', { name: 'Remove this step' })[0]);
        expect(order()).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: 'Discard draft' }));
        expect(order()).toHaveLength(3);
        expect(order()[1]).toMatch(/Keep the rows where/);
    });

    it('shows the profile above each column, with the values of a personal column to its owner and the label of a profile of a prefix', async () => {
        const api = modelApi(LIST());
        api.profile.mockResolvedValue(PROFILE({ truncated: true, rows: 100_000, leftOut: 2 }));
        open([FROM], { api });
        const grid = await screen.findByTestId('preview-grid');
        await waitFor(() => expect(within(grid).getByText('anna@example.test to bram@example.test')).toBeInTheDocument());
        expect(within(grid).getByText('1 to 5')).toBeInTheDocument();
        expect(within(grid).getByText('Personal: e-mail address')).toBeInTheDocument();
        expect(screen.getByText(/cover only the first 100,000 rows of this step/)).toBeInTheDocument();
        expect(screen.getByText(/2 columns are left out/)).toBeInTheDocument();
        expect(api.profile).toHaveBeenCalledWith('app-1', { tableId: 'tbl_mod001', steps: [FROM], upTo: 0 });
    });

    it('lists the rows that did not fit with the text the source had and why', async () => {
        const api = modelApi(LIST());
        const bad: QuarantineView = QUARANTINE({
            total: 3, groups: [{ table: 'Contacts (raw)', field: 'amount', reason: 'not a number', code: 'not_number', count: 3 }],
            rows: ['abc', '12,x', 'zzz'].map((cell, i) => ({ table: 'Contacts (raw)', rowKey: `k${i}`, field: 'amount', cell, reason: 'not a number', code: 'not_number', stepId: null, at: null, personal: null })),
        });
        api.quarantine.mockResolvedValue(bad);
        open([FROM], { api });
        const box = await screen.findByTestId('quarantine');
        expect(within(box).getByText(/3 values did not fit and were set aside/)).toBeInTheDocument();
        expect(within(box).getAllByText('not a number')).toHaveLength(3);
        expect(within(box).getByText('12,x')).toBeInTheDocument();
        expect(within(box).getByText('They are kept for 14 days.')).toBeInTheDocument();
    });

    it('has one AI button, labelled Edit, that drafts a request about the chosen step and sends nothing', async () => {
        const { user, askAi } = open([FROM, FILTER]);
        await screen.findByTestId('preview-grid');
        expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: /Keep the rows where/ }));
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith('Change step 2 of "Contacts": ', { kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 1, stepKind: 'filter' });
    });

    it('the add button of a choice stays off until the form says enough, and a wrong name is told in words', async () => {
        const { user } = open();
        await chooseStep(user, 'Add a column from a formula');
        const form = await screen.findByTestId('step-settings');
        const add = within(form).getByRole('button', { name: 'Add this step' });
        expect(add).toBeDisabled();
        await user.type(within(form).getByLabelText('Name of the new column'), 'Amount');
        await user.type(within(form).getByLabelText('Formula'), '1');
        expect(within(form).getByText('There is already a column called amount. Pick another name.')).toBeInTheDocument();
        expect(add).toBeDisabled();
    });

    it('checks a formula as it is typed: the server\'s sentence when it cannot work, and over how many rows it gives a value when it can', async () => {
        const api = modelApi(LIST());
        const { user } = open([FROM], { api });
        await chooseStep(user, 'Add a column from a formula');
        const form = await screen.findByTestId('step-settings');
        await user.type(within(form).getByLabelText('Name of the new column'), 'Big');
        await user.type(within(form).getByLabelText('Formula'), 'amount * 10');
        expect(await within(form).findByText('This formula gives a value for 6 of 6 rows.', {}, { timeout: 3000 })).toBeInTheDocument();
        expect(api.columnCheck).toHaveBeenLastCalledWith('app-1', { tableId: 'tbl_mod001', steps: [FROM], upTo: 0, name: 'big', expr: 'amount * 10' });
        api.columnCheck.mockResolvedValue(CHECK({ ok: false, errors: ['"nothing_here" is not a column at this step'], rows: null, filled: null }));
        await user.type(within(form).getByLabelText('Formula'), ' + nothing_here');
        expect(await within(form).findByText('"nothing_here" is not a column of this step.', {}, { timeout: 3000 })).toBeInTheDocument();
    });
});

describe('QueryEditor, a column from given results', () => {
    afterEach(() => resetColumnProposals());

    it('finds a formula from the results typed for a few rows, by the server and without the assistant, and adds it as an unsaved step', async () => {
        const { user, api, askAi } = open();
        await screen.findByTestId('preview-grid');
        await chooseStep(user, 'Add a column by giving results');
        const panel = await screen.findByTestId('column-panel');
        const find = within(panel).getByRole('button', { name: 'Find a formula' });
        expect(find).toBeDisabled();
        expect(within(panel).queryByTestId('column-words')).toBeNull();
        await user.type(within(panel).getByLabelText('Name for the column'), 'Big');
        await user.type(within(panel).getByLabelText('The result you want 1'), '10');
        await user.type(within(panel).getByLabelText('The result you want 2'), '50');
        await user.click(find);
        const card = await within(panel).findByTestId('column-proposal');
        expect(api.columnSuggest).toHaveBeenCalledWith('app-1', {
            tableId: 'tbl_mod001', steps: [FROM], upTo: 0, name: 'big',
            examples: [{ values: { email: 'anna@example.test', amount: 1 }, output: '10' }, { values: { email: 'bram@example.test', amount: 5 }, output: '50' }],
        });
        expect(within(card).getByText('big = amount * 10')).toBeInTheDocument();
        expect(within(card).getByText('Gives your result for 2 of 2 rows you typed.')).toBeInTheDocument();
        expect(within(card).getByText('It gives a value for 6 of 6 rows.')).toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: 'Use this column' }));
        expect(screen.getByText('New column big = amount * 10')).toBeInTheDocument();
        expect(screen.getByTestId('draft-status').textContent).toMatch(/^Draft/);
        expect(api.setRecipe).not.toHaveBeenCalled();
        expect(askAi).not.toHaveBeenCalled();
    });

    it('says so when no formula gives what was typed', async () => {
        const api = modelApi(LIST());
        api.columnSuggest.mockResolvedValue(SUGGESTIONS({ suggestions: [] }));
        const { user } = open([FROM], { api });
        await chooseStep(user, 'Add a column by giving results');
        await user.type(await screen.findByLabelText('The result you want 1'), 'zzz');
        await user.click(screen.getByRole('button', { name: 'Find a formula' }));
        expect(await screen.findByText('No formula gives what you typed. Give a few more rows, or check what you typed.')).toBeInTheDocument();
    });

    it('has no box for words while the assistant in the query editor is off', async () => {
        const off = open();
        await chooseStep(off.user, 'Add a column by giving results');
        expect(screen.queryByTestId('column-words')).toBeNull();
    });

    it('with the assistant on: one Edit button, and its request carries the words and the typed rows without the personal e-mail column', async () => {
        const { user, askAi } = open([FROM], { queryAi: true });
        await screen.findByTestId('preview-grid');
        await chooseStep(user, 'Add a column by giving results');
        const panel = await screen.findByTestId('column-panel');
        await user.type(within(panel).getByLabelText('Name for the column'), 'Big');
        await user.type(within(panel).getByLabelText('The result you want 2'), '50');
        await user.type(within(panel).getByLabelText('Or describe it in words'), 'five times the amount');
        expect(within(panel).getByText('These columns hold personal data and are left out of the request: email.')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        const [text, context] = askAi.mock.calls[0];
        expect(text).toBe('Add a column "Big" to "Contacts" after step 1: five times the amount\nExamples (the values of the row, then the result I want):\n- amount = 5 → "50"');
        expect(text).not.toContain('example.test');
        expect(context).toEqual({ kind: 'recipeStep', tableId: 'tbl_mod001', stepIndex: 0, stepKind: 'from' });
    });

    it('draws a step the assistant proposed dashed in the step list, in words and without its tool text; Apply adds it to the draft, Dismiss drops it', async () => {
        const { user, api } = open([FROM, FILTER]);
        await screen.findByTestId('preview-grid');
        act(() => publishColumnProposal({ tableId: 'tbl_other', upTo: 0, name: 'x', expr: 'amount', step: { derive: { x: 'amount' } }, type: 'number', rows: 1, filled: 1, capped: false, at: 1 }));
        expect(screen.queryByTestId('proposed-step')).toBeNull();
        act(() => publishColumnProposal({ tableId: 'tbl_mod001', upTo: 0, name: 'big', expr: 'amount * 10', step: { derive: { big: 'amount * 10' } }, type: 'number', rows: 6, filled: 5, capped: false, at: 2 }));
        const proposed = await screen.findByTestId('proposed-step');
        // In the list, right after the step it was made for, before the step that follows.
        const items = within(screen.getByTestId('step-list')).getAllByRole('listitem');
        expect(items[1]).toBe(proposed);
        expect(proposed.className).toMatch(/border-dashed/);
        expect(within(proposed).getByText('Proposed step, after step 1')).toBeInTheDocument();
        expect(within(proposed).getByText('New column big = amount * 10')).toBeInTheDocument();
        expect(within(proposed).getByText('It gives a value for 5 of 6 rows.')).toBeInTheDocument();
        expect(proposed.textContent).not.toMatch(/[{}]|derive|app_propose_column/);
        await user.click(within(proposed).getByRole('button', { name: 'Apply' }));
        expect(screen.queryByTestId('proposed-step')).toBeNull();
        expect(within(screen.getByTestId('step-list')).getAllByRole('listitem')[1].textContent).toMatch(/New column big = amount \* 10/);
        expect(screen.getByTestId('draft-status').textContent).toMatch(/^Draft/);
        expect(api.setRecipe).not.toHaveBeenCalled();
        act(() => publishColumnProposal({ tableId: 'tbl_mod001', upTo: 0, name: 'more', expr: 'amount', step: { derive: { more: 'amount' } }, type: 'number', rows: 6, filled: 6, capped: false, at: 3 }));
        await user.click(within(await screen.findByTestId('proposed-step')).getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByTestId('proposed-step')).toBeNull();
    });
});

describe('QueryEditor, the draft and publishing', () => {
    afterEach(() => resetColumnProposals());

    it('keeps the draft when the editor closes and comes back, also after a reload of the page', async () => {
        const first = open([FROM, FILTER]);
        await first.user.click((await screen.findAllByRole('button', { name: 'Remove this step' }))[0]);
        expect(screen.getByTestId('draft-status').textContent).toMatch(/^Draft · 1 changed/);
        first.unmount();
        expect(screen.queryByTestId('step-list')).toBeNull();
        open([FROM, FILTER]);
        const list = await screen.findByTestId('step-list');
        expect(within(list).getAllByRole('listitem')).toHaveLength(1);
        expect(screen.getByTestId('draft-status').textContent).toMatch(/^Draft · 1 changed/);
        expect(first.api.setRecipe).not.toHaveBeenCalled();
    });

    it('"Publish changes" shows rows changed, new and gone, and publishes only on "Publish"', async () => {
        const { user, api } = open([FROM, FILTER]);
        await user.click((await screen.findAllByRole('button', { name: 'Remove this step' }))[0]);
        await user.click(screen.getByRole('button', { name: 'Publish changes' }));
        const summary = await screen.findByTestId('publish-summary');
        await waitFor(() => expect(within(summary).getAllByTestId('publish-count').map((c) => c.textContent)).toEqual(['2rows change', '0rows are new', '1rows disappear']));
        expect(api.compare).toHaveBeenCalledWith('app-1', 'tbl_mod001', [FROM]);
        expect(within(summary).getByText('The table goes from 6 to 5 rows.')).toBeInTheDocument();
        expect(api.setRecipe).not.toHaveBeenCalled();
        // Back to the draft: nothing is published.
        await user.click(within(summary).getByRole('button', { name: 'Back to the draft' }));
        expect(screen.queryByTestId('publish-summary')).toBeNull();
        expect(api.setRecipe).not.toHaveBeenCalled();
        await publish(user);
        await waitFor(() => expect(api.setRecipe).toHaveBeenCalledWith('app-1', 'tbl_mod001', [FROM], { publish: true }));
    });

    it('lists the checks under the steps in words, each saying whether it warns or holds the refresh', async () => {
        open([FROM], { table: { checkList: [
            { kind: 'unique', severity: 'block', name: null, field: null, fields: ['email'], values: [], min: null, max: null, expr: null, table: null, toField: null },
            { kind: 'row_count', severity: 'warn', name: null, field: null, fields: [], values: [], min: 1000, max: 5000, expr: null, table: null, toField: null },
            { kind: 'relationship', severity: 'warn', name: null, field: 'email', fields: [], values: [], min: null, max: null, expr: null, table: 'tbl_raw002', toField: 'email' },
        ] } });
        const checks = await screen.findByTestId('checks');
        expect(within(checks).getByText('email is unique')).toBeInTheDocument();
        expect(within(checks).getByText('holds the refresh')).toBeInTheDocument();
        expect(within(checks).getByText('Between 1,000 and 5,000 rows')).toBeInTheDocument();
        expect(within(checks).getByText('Every email is found in email of Cities (raw)')).toBeInTheDocument();
    });

    it('a click on a column name opens its panel in place of the steps; closing it brings the steps back', async () => {
        const { user, api } = open([FROM]);
        const grid = await screen.findByTestId('preview-grid');
        await user.click(within(grid).getByRole('button', { name: 'amount' }));
        const detail = await screen.findByTestId('column-detail');
        expect(screen.queryByTestId('step-list')).toBeNull();
        expect(within(detail).getByText('Different values')).toBeInTheDocument();
        await waitFor(() => expect(api.impact).toHaveBeenCalledWith('app-1', { tableId: 'tbl_mod001', field: 'amount' }));
        await user.click(within(detail).getByRole('button', { name: '‹ Steps' }));
        expect(await screen.findByTestId('step-list')).toBeInTheDocument();
    });

    it('the column panel shows an empty count of 0, and names the measure that reads the column under Used by', async () => {
        const api = modelApi(LIST());
        api.impact.mockResolvedValue({ impact: [{ kind: 'measure', key: 'revenue', name: 'Revenue' }] });
        const { user } = open([FROM], { api });
        await user.click(within(await screen.findByTestId('preview-grid')).getByRole('button', { name: 'amount' }));
        const detail = await screen.findByTestId('column-detail');
        // A number column: no blank texts to count, and every row holds a value.
        expect(within(detail).getByText('Empty').nextElementSibling?.textContent).toBe('0');
        expect(await within(detail).findByText('· The measure "Revenue" reads it')).toBeInTheDocument();
        expect(within(detail).queryByText('Nothing else in the app uses this.')).toBeNull();
    });
});
