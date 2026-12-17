import { createRequire } from 'module';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./useAppRoles', () => ({ default: vi.fn() }));

import RowRuleEditor from './RowRuleEditor';
import useAppRoles from './useAppRoles';

// The gateway that has to accept whatever the pickers produce.
const requireServer = createRequire(import.meta.url);
const gateway = requireServer('../../../../../../../server/appStudio/rlsGateway.js');

let saveTableAccess;

const tasks = (rowFilters = {}, extra = {}) => ({
    id: 't1',
    key: 'tasks',
    name: 'Tasks',
    fields: [
        { key: 'owner_id', name: 'Owner', type: 'text' },
        { key: 'status', name: 'Status', type: 'select', options: ['open', 'closed'] },
        { key: 'amount', name: 'Amount', type: 'number' },
    ],
    access: { default: 'app', roles: {}, rowFilters },
    ...extra,
});

function mockRoles(tables) {
    useAppRoles.mockReturnValue({
        roles: [{ key: 'member', label: 'Member' }],
        tables,
        saveTableAccess,
        savingAccess: false,
    });
}

beforeEach(() => {
    saveTableAccess = vi.fn().mockResolvedValue({});
    mockRoles([tasks()]);
});

describe('RowRuleEditor — building a rule without typing code', () => {
    it('writes the same expression the server accepts from three dropdowns', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.id');

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const [tableId, patch] = saveTableAccess.mock.calls[0];
        expect(tableId).toBe('t1');
        expect(patch.rowFilters).toEqual({ member: 'record.owner_id == viewer.id' });
        expect(patch.roles.member.read).toBe('all');
    });

    it('saves a typed value as a quoted literal', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Column, condition 1'), 'status');
        await user.selectOptions(getByLabelText('Value, condition 1'), 'open');

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        expect(saveTableAccess.mock.calls[0][1].rowFilters).toEqual({ member: 'record.status == "open"' });
    });

    it('shows a saved rule as picker conditions, not as text', () => {
        mockRoles([tasks({ member: 'record.owner_id == viewer.id && record.status == "open"' })]);
        const { getByLabelText, queryByLabelText } = render(<RowRuleEditor appId="a1" />);
        expect(queryByLabelText('Row rule expression')).toBeNull();
        expect(getByLabelText('Column, condition 1').value).toBe('owner_id');
        expect(getByLabelText('Compare with, condition 1').value).toBe('viewer.id');
        expect(getByLabelText('Value, condition 2').value).toBe('open');
    });

    it('produces a rule the server gateway accepts and binds every value in', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.id');
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Column, condition 2'), 'amount');
        await user.selectOptions(getByLabelText('Test, condition 2'), '>');
        await user.clear(getByLabelText('Value, condition 2'));
        await user.type(getByLabelText('Value, condition 2'), '100');

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const expr = saveTableAccess.mock.calls[0][1].rowFilters.member;
        expect(expr).toBe('record.owner_id == viewer.id && record.amount > 100');
        expect(gateway.validateRowFilter(expr, tasks())).toEqual({ ok: true, errors: [] });
        expect(gateway.rowFilterToSql(expr, { id: 'alice' }, tasks()))
            .toEqual({ sql: '(("owner_id" = ?) AND ("amount" > ?))', params: ['alice', 100] });
    });

    it('refuses to save a half-filled condition instead of silently widening the rule', async () => {
        const user = userEvent.setup();
        const { getByText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        expect(getByText('Fill in the value.')).toBeTruthy();
        expect(getByText('Save row access').disabled).toBe(true);
    });
});

describe('RowRuleEditor — the raw expression stays reachable', () => {
    it('carries the built rule into the raw box and back', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Only rows they added themselves'));
        await user.click(getByText('Write it myself'));
        expect(getByLabelText('Row rule expression').value).toBe('record.created_by == viewer.id');

        await user.click(getByText('Back to the picker'));
        expect(getByLabelText('Column, condition 1').value).toBe('created_by');
    });

    it('opens a rule the pickers cannot show in the raw box, untouched', async () => {
        const user = userEvent.setup();
        const expr = 'record.owner_id == viewer.id && (record.status == "open" || record.amount > 5)';
        mockRoles([tasks({ member: expr })]);
        const { getByLabelText, getByText } = render(<RowRuleEditor appId="a1" />);
        expect(getByLabelText('Row rule expression').value).toBe(expr);
        expect(getByText('Back to the picker').disabled).toBe(true);
        expect(getByText(/stays as text — it is saved exactly as written/)).toBeTruthy();

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        expect(saveTableAccess.mock.calls[0][1].rowFilters).toEqual({ member: expr });
    });

    it('flags an out-of-subset rule and blocks saving', () => {
        mockRoles([tasks({ member: 'lower(record.owner_id) == "x"' })]);
        const { getByText, container } = render(<RowRuleEditor appId="a1" />);
        expect(container.querySelector('[data-rule-error]')).toBeTruthy();
        expect(getByText('Save row access').disabled).toBe(true);
    });

    it('inserts a column into the raw box', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Write it myself'));
        await user.click(getByText('record.owner_id'));
        expect(getByLabelText('Row rule expression').value).toContain('record.owner_id');
    });
});

describe('RowRuleEditor — who ends up seeing what', () => {
    it('spells out the rows, the writes and the owner exemption', () => {
        mockRoles([tasks({ member: 'record.owner_id == viewer.id' })]);
        const { getByTestId } = render(<RowRuleEditor appId="a1" />);
        const text = getByTestId('row-rule-outcome').textContent;
        expect(text).toContain('Member sees only the rows in Tasks where Owner is the person opening the app.');
        expect(text).toMatch(/change or delete every row they can see/);
        expect(text).toMatch(/you always see and change every row yourself/);
    });

    it('says what the "only the rows they added" preset really hands out', async () => {
        const user = userEvent.setup();
        const { getByText, getByTestId } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Only the rows they added'));
        const text = getByTestId('row-rule-outcome').textContent;
        expect(text).toContain('Member sees only the rows in Tasks they added themselves.');
        expect(text).toMatch(/add new rows, and change or delete the rows they added/);
    });

    it('says a rule changes nothing when the role has no access', async () => {
        const user = userEvent.setup();
        const { getByText, getByTestId } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('No access'));
        expect(getByTestId('row-rule-outcome').textContent).toMatch(/cannot add any\. A row rule changes nothing here\./);
    });
});

describe('RowRuleEditor — a role set up in more detail than the presets', () => {
    // Read every row, change nothing: what the AI builder writes for a look-only role.
    const lookOnly = () => tasks({}, {
        access: {
            default: 'app',
            roles: { member: { read: 'all', create: false, update: 'none', delete: 'none' } },
            rowFilters: {},
        },
    });

    it('saves a rule without handing out changing and deleting on the way', async () => {
        const user = userEvent.setup();
        mockRoles([lookOnly()]);
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.id');

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const patch = saveTableAccess.mock.calls[0][1];
        expect(patch.roles.member).toEqual({ read: 'all', create: false, update: 'none', delete: 'none' });
        expect(patch.rowFilters).toEqual({ member: 'record.owner_id == viewer.id' });
    });

    it('says so instead of highlighting a preset it is not, and describes what it really is', () => {
        mockRoles([lookOnly()]);
        const { getByText, getByTestId, container } = render(<RowRuleEditor appId="a1" />);
        const presets = container.querySelector('[role="radiogroup"][aria-label="Start with"]');
        const checked = [...presets.querySelectorAll('[role="radio"]')].filter((b) => b.getAttribute('aria-checked') === 'true');
        expect(checked).toHaveLength(0);
        expect(getByText(/more detailed mix of what it may do/)).toBeTruthy();
        expect(getByTestId('row-rule-outcome').textContent)
            .toMatch(/cannot add, change or delete anything — they can only look\./);
    });

    it('replaces the mix once a preset is picked, and only then', async () => {
        const user = userEvent.setup();
        mockRoles([lookOnly()]);
        const { getByText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('See, change and delete every row'));

        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        expect(saveTableAccess.mock.calls[0][1].roles.member)
            .toEqual({ read: 'all', create: true, update: 'all', delete: 'all' });
    });
});

describe('RowRuleEditor — unsaved work', () => {
    it('confirms before switching table throws away an unsaved rule', async () => {
        const user = userEvent.setup();
        mockRoles([tasks(), { ...tasks(), id: 't2', key: 'notes', name: 'Notes' }]);
        const { getByLabelText, getByText, queryByText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Only rows they added themselves'));

        await user.selectOptions(getByLabelText('Table'), 't2');
        expect(getByText('Discard your unsaved changes?')).toBeTruthy();
        // Nothing switched yet, and the unsaved rule is still on screen.
        expect(getByLabelText('Column, condition 1').value).toBe('created_by');

        await user.click(getByText('Keep editing'));
        expect(queryByText('Discard your unsaved changes?')).toBeNull();
        expect(getByLabelText('Table').value).toBe('t1');

        await user.selectOptions(getByLabelText('Table'), 't2');
        await user.click(getByText('Discard changes'));
        expect(getByLabelText('Table').value).toBe('t2');
        expect(getByText('Add a condition')).toBeTruthy();
    });

    it('switches without asking when nothing was edited', async () => {
        const user = userEvent.setup();
        mockRoles([tasks(), { ...tasks(), id: 't2', key: 'notes', name: 'Notes' }]);
        const { getByLabelText, queryByText } = render(<RowRuleEditor appId="a1" />);
        await user.selectOptions(getByLabelText('Table'), 't2');
        expect(queryByText('Discard your unsaved changes?')).toBeNull();
        expect(getByLabelText('Table').value).toBe('t2');
    });

    it('does not claim unsaved changes for a stored rule it only re-spells', async () => {
        const user = userEvent.setup();
        // `===` and a flipped comparison compile to the same SQL, so reading them
        // back into pickers must not look like an edit.
        mockRoles([
            tasks({ member: 'viewer.id === record.owner_id' }),
            { ...tasks(), id: 't2', key: 'notes', name: 'Notes' },
        ]);
        const onDirtyChange = vi.fn();
        const { getByLabelText, queryByText } = render(<RowRuleEditor appId="a1" onDirtyChange={onDirtyChange} />);
        expect(onDirtyChange).not.toHaveBeenCalledWith(true);
        await user.selectOptions(getByLabelText('Table'), 't2');
        expect(queryByText('Discard your unsaved changes?')).toBeNull();
    });
});

describe('RowRuleEditor — a rule per action, and the person\'s groups', () => {
    it('saves one rule as text, exactly as before, when nothing about actions is touched', async () => {
        const user = userEvent.setup();
        const { getByText, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.groups');
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const patch = saveTableAccess.mock.calls[0][1];
        expect(patch.rowFilters).toEqual({ member: 'record.owner_id in viewer.groups' });
        expect(gateway.validateRowFilter(patch.rowFilters.member, tasks())).toEqual({ ok: true, errors: [] });
    });

    it('opens a stored rule per action on its own action and keeps the others when one is edited', async () => {
        const user = userEvent.setup();
        mockRoles([tasks({ member: { read: 'record.status == "open"', delete: 'record.owner_id == viewer.id' } })]);
        const { getByText, getByRole, getByTestId, getByLabelText } = render(<RowRuleEditor appId="a1" />);
        expect(getByRole('radio', { name: 'A rule per action' }).getAttribute('aria-checked')).toBe('true');
        expect(getByRole('radio', { name: 'Seeing (rule set)' }).getAttribute('aria-checked')).toBe('true');
        expect(getByTestId('row-rule-outcome').textContent).toMatch(/They can change only the rows the rule for seeing lets through\./);
        expect(getByTestId('row-rule-outcome').textContent).toMatch(/They can delete only the rows where Owner is the person opening the app\./);

        await user.click(getByRole('radio', { name: 'Changing' }));
        expect(getByTestId('row-rule-follows-read').textContent).toMatch(/follows the rule for seeing/);
        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.email');
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const patch = saveTableAccess.mock.calls[0][1];
        expect(patch.rowFilters).toEqual({ member: {
            read: 'record.status == "open"', update: 'record.owner_id == viewer.email', delete: 'record.owner_id == viewer.id',
        } });
        expect(gateway.validateRowFilter(patch.rowFilters.member, tasks())).toEqual({ ok: true, errors: [] });
    });

    it('leaves an action without a rule out, so it follows seeing, and writes every row as true', async () => {
        const user = userEvent.setup();
        mockRoles([tasks({ member: { read: 'record.status == "open"' } })]);
        const { getByText, getByRole, getByTestId, queryByTestId, queryByText } = render(<RowRuleEditor appId="a1" />);
        // Seeing is the rule the others follow: it gets no "every row" shortcut and no note.
        expect(queryByTestId('row-rule-follows-read')).toBeNull();
        expect(queryByText('Every row, whatever the rule for seeing says')).toBeNull();
        expect(getByTestId('row-rule-outcome').textContent).toMatch(/They can delete only the rows the rule for seeing lets through\./);

        await user.click(getByRole('radio', { name: 'Deleting' }));
        await user.click(getByText('Every row, whatever the rule for seeing says'));
        expect(getByTestId('row-rule-every-row')).toBeTruthy();
        expect(getByTestId('row-rule-outcome').textContent).toMatch(/No row rule narrows which rows they can delete\./);
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const patch = saveTableAccess.mock.calls[0][1];
        // Changing stays left out: the server reads that as the rule for seeing.
        expect(patch.rowFilters).toEqual({ member: { read: 'record.status == "open"', delete: 'true' } });
        expect(gateway.validateRowFilter(patch.rowFilters.member, tasks())).toEqual({ ok: true, errors: [] });
    });

    it('splits one rule into the same rule per action, so the switch alone changes nothing that is enforced', async () => {
        const user = userEvent.setup();
        mockRoles([tasks({ member: 'record.owner_id == viewer.id' })]);
        const { getByText, getByRole } = render(<RowRuleEditor appId="a1" />);
        await user.click(getByRole('radio', { name: 'A rule per action' }));
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        expect(saveTableAccess.mock.calls[0][1].rowFilters).toEqual({ member: {
            read: 'record.owner_id == viewer.id', update: 'record.owner_id == viewer.id', delete: 'record.owner_id == viewer.id',
        } });
    });

    it('never rewrites a stored rule it cannot show', async () => {
        const user = userEvent.setup();
        mockRoles([tasks({ member: { kind: 'binop', op: '==', a: { kind: 'bool', v: true }, b: { kind: 'bool', v: true } } })]);
        const { getByText, getByTestId, getByRole } = render(<RowRuleEditor appId="a1" />);
        expect(getByTestId('row-rule-kept')).toBeTruthy();
        await user.click(getByRole('radio', { name: 'Only the rows they added' }));
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        const patch = saveTableAccess.mock.calls[0][1];
        expect('rowFilters' in patch).toBe(false);
        expect(patch.roles.member.read).toBe('own');
    });

    it('recommends viewer.orgId on a rule that reads viewer.organizationId, and still saves it', async () => {
        const user = userEvent.setup();
        mockRoles([tasks({ member: 'record.org_id == viewer.organizationId' })]);
        const { getByText, getByTestId, getByRole } = render(<RowRuleEditor appId="a1" />);
        expect(getByTestId('row-rule-advice').textContent).toMatch(/Use viewer\.orgId in a new rule/);
        await user.click(getByRole('radio', { name: 'Only the rows they added' }));
        await user.click(getByText('Save row access'));
        await waitFor(() => expect(saveTableAccess).toHaveBeenCalled());
        expect(saveTableAccess.mock.calls[0][1].rowFilters).toEqual({ member: 'record.org_id == viewer.organizationId' });
    });
});

describe('RowRuleEditor — opened from a cell of the access grid', () => {
    it('switches to the table and role of the cell, and asks first when there is an unsaved change', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue({
            roles: [{ key: 'member', label: 'Member' }, { key: 'manager', label: 'Manager' }],
            tables: [tasks(), tasks({}, { id: 't2', key: 'notes', name: 'Notes' })],
            saveTableAccess,
            savingAccess: false,
        });
        const { getByLabelText, getByText, rerender, findByText } = render(<RowRuleEditor appId="a1" />);
        expect(getByLabelText('Table')).toHaveValue('t1');
        rerender(<RowRuleEditor appId="a1" focus={{ tableId: 't2', roleKey: 'manager', n: 1 }} />);
        expect(getByLabelText('Table')).toHaveValue('t2');
        expect(getByLabelText('Role')).toHaveValue('manager');

        await user.click(getByText('Add a condition'));
        await user.selectOptions(getByLabelText('Compare with, condition 1'), 'viewer.id');
        rerender(<RowRuleEditor appId="a1" focus={{ tableId: 't1', roleKey: 'member', n: 2 }} />);
        expect(await findByText('Discard your unsaved changes?')).toBeInTheDocument();
        expect(getByLabelText('Table')).toHaveValue('t2');
        await user.click(getByText('Discard changes'));
        expect(getByLabelText('Table')).toHaveValue('t1');
        expect(getByLabelText('Role')).toHaveValue('member');
    });
});
