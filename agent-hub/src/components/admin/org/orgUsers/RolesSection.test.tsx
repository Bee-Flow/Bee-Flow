import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import RolesSection from './RolesSection';

const counts = (c: Partial<Record<'mainUsers' | 'mainGroups' | 'extraUsers' | 'extraGroups' | 'invitations', number>>) => ({ mainUsers: 0, mainGroups: 0, extraUsers: 0, extraGroups: 0, invitations: 0, ...c });
const CATALOG = {
    roles: [
        { id: 'org_admin', permissions: ['org_admin', 'manage_users', 'use_notebooks'], custom: false, label: 'Organisation Admin', counts: counts({ mainUsers: 1 }) },
        { id: 'member', permissions: ['use_notebooks', 'use_approvals'], custom: false, label: 'Member', counts: counts({ mainUsers: 3, mainGroups: 1 }) },
        { id: 'role_a', permissions: ['use_notebooks', 'admin_monitoring'], custom: true, label: 'Reviewer', description: 'Reads the reports', counts: counts({ extraUsers: 1 }) },
        { id: 'role_b', permissions: ['use_forms'], custom: true, label: 'Archivist', description: '', counts: counts({}) },
    ],
    editablePermissions: ['use_notebooks', 'use_forms', 'use_approvals'],
    customGrantable: [
        { id: 'use_notebooks', name: 'Notebooks', description: 'Personal notebooks', group: 'studio' },
        { id: 'use_forms', name: 'Forms', description: 'See the published forms', group: 'studio' },
        { id: 'use_approvals', name: 'Approvals', description: 'See approvals', group: 'studio' },
        { id: 'manage_users', name: 'Manage Users', description: 'Add and remove people', group: 'actions' },
        { id: 'admin_compliance', name: 'Compliance Center', group: 'admin' },
        { id: 'admin_monitoring', name: 'Usage & Monitoring', description: 'See usage', group: 'admin', held: false },
    ],
    limits: { customRoles: 50, extraRoles: 20 },
};
const NONE = { mainUsers: [], mainGroups: [], extraUsers: [], extraGroups: [] };
const ASSIGNMENTS = {
    orgId: 'o1',
    users: { u2: ['role_a'], u3: ['role_x'] },
    groups: {},
    byRole: {
        role_a: { ...NONE, extraUsers: [{ id: 'u2', name: 'Ans' }] },
        member: { ...NONE, mainUsers: [{ id: 'u1', name: 'Jan' }] },
    },
};
const USERS = [{ id: 'u1', displayName: 'Jan', email: 'jan@example.org' }, { id: 'u2', displayName: 'Ans', email: 'ans@example.org' }, { id: 'u3', displayName: 'Bas', email: 'bas@example.org' }];
const GROUPS = [{ id: 'g1', name: 'Finance' }];

interface Call { method: string; path: string; body: unknown }
let calls: Call[];
/** A refusal to answer the next write with, by "METHOD /path". */
let refusals: Record<string, { status: number; body: unknown }>;

beforeEach(() => {
    calls = [];
    refusals = {};
    const reads: Record<string, unknown> = { '/auth/org-roles': CATALOG, '/auth/org-roles/assignments': ASSIGNMENTS, '/auth/users': USERS, '/auth/groups': GROUPS };
    vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split('?')[0].replace(/^.*(?=\/auth\/)/, '');
        const method = init?.method ?? 'GET';
        const headers = { 'content-type': 'application/json' };
        if (method === 'GET') return new Response(JSON.stringify(reads[path] ?? {}), { status: 200, headers });
        calls.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
        const refused = refusals[`${method} ${path}`];
        if (refused) return new Response(JSON.stringify(refused.body), { status: refused.status, headers });
        return new Response(JSON.stringify({ role: { id: 'role_new' }, success: true }), { status: 200, headers });
    }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderSection = (canEditRoles = true) => render(withQueryClient(<RolesSection canEditRoles={canEditRoles} />));
const row = (id: string) => screen.findByTestId(`role-row-${id}`);
const openRole = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole('button', { name: `Open ${name}` }));
const whoOf = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole('button', { name: `Who has ${name}` }));

describe('Roles overview', () => {
    it('lists built-in roles first, with who has them and what they give access to', async () => {
        renderSection();
        await row('role_a');
        expect(screen.getAllByTestId(/^role-row-/).map((r) => r.getAttribute('data-testid')))
            .toEqual(['role-row-org_admin', 'role-row-member', 'role-row-role_b', 'role-row-role_a']);
        const member = await row('member');
        expect(within(member).getByText('3 people · 1 group')).toBeInTheDocument();
        expect(within(await row('role_a')).getByText('1 person')).toBeInTheDocument();
        expect(within(await row('role_b')).getByText('Nobody yet')).toBeInTheDocument();
        expect(within(member).getByText('Studio 2')).toBeInTheDocument();
        expect(within(await row('role_a')).getByText('Studio 1 · Admin pages 1')).toBeInTheDocument();
        expect(within(member).getByText('Built-in')).toBeInTheDocument();
        expect(within(await row('role_a')).getByText('Custom')).toBeInTheDocument();
    });

    it('filters by name and offers New role only to someone who may edit', async () => {
        const user = userEvent.setup();
        const { unmount } = renderSection();
        await user.type(await screen.findByRole('searchbox', { name: 'Search roles' }), 'review');
        expect(screen.queryByTestId('role-row-member')).not.toBeInTheDocument();
        expect(screen.getByTestId('role-row-role_a')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'New role' })).toBeInTheDocument();
        unmount();
        renderSection(false);
        await row('member');
        expect(screen.queryByRole('button', { name: 'New role' })).not.toBeInTheDocument();
    });
});

describe('Role drawer', () => {
    it('saves only the switchable part of a built-in role, and shows Save only after a change', async () => {
        const user = userEvent.setup();
        renderSection();
        await openRole(user, 'Member');
        expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
        await user.click(screen.getByTestId('perm-use_forms'));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(calls).toEqual([{ method: 'PUT', path: '/auth/org-roles/member', body: { permissions: ['use_notebooks', 'use_approvals', 'use_forms'] } }]));
    });

    it('lists what a built-in role always includes, read-only', async () => {
        const user = userEvent.setup();
        renderSection();
        await openRole(user, 'Organisation admin');
        expect(screen.getByText('Always included with this role')).toBeInTheDocument();
        expect(screen.getByText('Add, remove, and assign roles to organisation members')).toBeInTheDocument();
        expect(screen.queryByTestId('perm-manage_users')).not.toBeInTheDocument();
        expect(screen.getByTestId('perm-use_notebooks')).toBeChecked();
    });

    it('keeps dormant permissions when an unrelated setting is saved without the product', async () => {
        const user = userEvent.setup();
        const reviewer = CATALOG.roles.find((r) => r.id === 'role_a')!;
        reviewer.permissions.push('admin_compliance');
        try {
            renderSection();
            await openRole(user, 'Reviewer');
            expect(screen.queryByTestId('perm-admin_compliance')).toBeNull();
            expect(screen.queryByText('Compliance Center')).toBeNull();
            await user.click(screen.getByTestId('perm-manage_users'));
            await user.click(screen.getByRole('button', { name: 'Save' }));
            await waitFor(() => expect(calls[0]?.body).toEqual({ permissions: [...reviewer.permissions, 'manage_users'] }));
        } finally {
            reviewer.permissions.pop();
        }
    });

    it('saves a custom role through the custom update and shows a refusal in plain words', async () => {
        const user = userEvent.setup();
        refusals['PATCH /auth/org-roles/role_a'] = { status: 403, body: { error: 'no', code: 'permission_not_held' } };
        renderSection();
        await openRole(user, 'Reviewer');
        await user.click(screen.getByTestId('perm-manage_users'));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await screen.findByText('You cannot give a role permissions you do not have yourself.')).toBeInTheDocument();
        expect(calls).toEqual([{ method: 'PATCH', path: '/auth/org-roles/role_a', body: { permissions: ['use_notebooks', 'admin_monitoring', 'manage_users'] } }]);
    });

    it('shows a viewer who may not edit the permissions without switches', async () => {
        const user = userEvent.setup();
        renderSection(false);
        await openRole(user, 'Member');
        expect(screen.getByText('Approvals')).toBeInTheDocument();
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('does not delete a role that is in use, and lists who still has it', async () => {
        const user = userEvent.setup();
        refusals['DELETE /auth/org-roles/role_a'] = { status: 409, body: {
            error: 'in use', code: 'role_in_use',
            details: { counts: counts({ extraUsers: 1, extraGroups: 1 }), users: [{ id: 'u2', name: 'Ans' }], groups: [{ id: 'g1', name: 'Finance' }] },
        } };
        renderSection();
        await openRole(user, 'Reviewer');
        await user.click(screen.getByRole('tab', { name: 'Details' }));
        await user.click(screen.getByRole('button', { name: 'Delete role' }));
        await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete role' }));
        const dialog = await screen.findByRole('dialog', { name: 'This role is still in use' });
        expect(within(dialog).getByText('Ans')).toBeInTheDocument();
        expect(within(dialog).getByText('Finance')).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Show who has it' }));
        expect(screen.getByRole('tab', { name: /Assigned to/, selected: true })).toBeInTheDocument();
    });

    it('creates a role as a copy of another role', async () => {
        const user = userEvent.setup();
        renderSection();
        await user.click(await screen.findByRole('button', { name: 'New role' }));
        await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Auditor');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Start from' }), 'member');
        expect(screen.getByTestId('perm-use_approvals')).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Create role' }));
        await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/auth/org-roles', body: { label: 'Auditor', copyOf: 'member', permissions: ['use_notebooks', 'use_approvals'] } }]));
    });

    it('offers a permission the admin does not hold only greyed out', async () => {
        const user = userEvent.setup();
        renderSection();
        await user.click(await screen.findByRole('button', { name: 'New role' }));
        expect(screen.getByTestId('perm-admin_monitoring')).toBeDisabled();
        expect(screen.getByText('You do not have this yourself')).toBeInTheDocument();
        expect(screen.getByTestId('perm-use_forms')).toBeEnabled();
    });

    it('sends the chosen permissions when an empty role gets some', async () => {
        const user = userEvent.setup();
        renderSection();
        await user.click(await screen.findByRole('button', { name: 'New role' }));
        await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Forms only');
        await user.click(screen.getByTestId('perm-use_forms'));
        await user.click(screen.getByRole('button', { name: 'Create role' }));
        await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/auth/org-roles', body: { label: 'Forms only', permissions: ['use_forms'] } }]));
    });

    it('assigns a role as an additional role next to the ones the person already has', async () => {
        const user = userEvent.setup();
        renderSection();
        await whoOf(user, 'Archivist');
        await user.click(await screen.findByRole('button', { name: 'Assign' }));
        await user.type(screen.getByRole('searchbox', { name: 'Search people and groups' }), 'bas');
        await user.click(await screen.findByRole('button', { name: /Bas/ }));
        await waitFor(() => expect(calls).toEqual([{ method: 'PUT', path: '/auth/users/u3/org-roles', body: { roleIds: ['role_x', 'role_b'] } }]));
    });

    it('hands a role to a group, and takes it away from a person', async () => {
        const user = userEvent.setup();
        renderSection();
        await whoOf(user, 'Reviewer');
        await user.click(await screen.findByRole('button', { name: 'Take this role away from Ans' }));
        await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', path: '/auth/users/u2/org-roles', body: { roleIds: [] } }));
        await user.click(screen.getByRole('button', { name: 'Assign' }));
        await user.click(await screen.findByRole('button', { name: /Finance/ }));
        await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', path: '/auth/groups/g1/org-roles', body: { roleIds: ['role_a'] } }));
    });

    it('explains that Organisation admin is a main role instead of offering Assign', async () => {
        const user = userEvent.setup();
        renderSection();
        await whoOf(user, 'Organisation admin');
        expect(await screen.findByText(/always a main role/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    });
});
