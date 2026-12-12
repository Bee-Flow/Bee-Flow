import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { renderWithClient } from '@/test/render';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GroupModal from './GroupModal';
import UserRoleFields from './UserRoleFields';
import { stubRoleServer } from './roleEditorsKit';
import type { GroupFormData, UserFormData } from './types';
import { EMPTY_IMAGE_LIMITS_INPUT } from '@/utils/imageLimits';
import RoleChips from '../people/RoleChips';

const t = ((_k: string, fallback: string, params?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''))) as never;

const USER = { id: 'u1', organizationId: 'o1', orgRole: 'member', groups: [] } as unknown as UserFormData;
let latestUser: UserFormData = USER;

function UserHarness({ start = USER }: { start?: UserFormData }) {
    const [userData, setUserData] = useState(start);
    latestUser = userData;
    return <UserRoleFields userData={userData} setUserData={setUserData} t={t} />;
}

const extrasGroup = () => screen.findByRole('group', { name: 'Additional roles' });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('user form: main role and additional roles', () => {
    it('offers built-in and custom roles as the main role, with a Custom tag on the custom ones', async () => {
        stubRoleServer();
        renderWithClient(<UserHarness />);
        const radios = await screen.findByRole('radiogroup', { name: 'Main role' });
        await waitFor(() => expect(within(radios).getByRole('radio', { name: /Reviewer/ })).toBeInTheDocument());
        expect(within(within(radios).getByRole('radio', { name: /Reviewer/ })).getByText('Custom')).toBeInTheDocument();
        expect(within(radios).getByRole('radio', { name: /Member/ })).toHaveAttribute('aria-checked', 'true');
    });

    it('never offers Organisation admin or the main role as an additional role', async () => {
        stubRoleServer();
        renderWithClient(<UserHarness />);
        const extras = await extrasGroup();
        expect(within(extras).queryByRole('button', { name: /Organisation admin/ })).not.toBeInTheDocument();
        expect(within(extras).queryByRole('button', { name: /^Member/ })).not.toBeInTheDocument();
        expect(within(extras).getByRole('button', { name: /Archivist/ })).toBeInTheDocument();
    });

    it('shows the stored additional roles as pressed and keeps the form unchanged until one is toggled', async () => {
        stubRoleServer();
        renderWithClient(<UserHarness />);
        const extras = await extrasGroup();
        expect(within(extras).getByRole('button', { name: /Reviewer/ })).toHaveAttribute('aria-pressed', 'true');
        expect(latestUser.extraRoles).toBeUndefined();
        await userEvent.click(within(extras).getByRole('button', { name: /Archivist/ }));
        expect(latestUser.extraRoles).toEqual(['role_a', 'role_b']);
    });

    it('moves a role from the additional list when it becomes the main role', async () => {
        stubRoleServer();
        renderWithClient(<UserHarness />);
        const extras = await extrasGroup();
        await userEvent.click(within(await screen.findByRole('radiogroup', { name: 'Main role' })).getByRole('radio', { name: /Reviewer/ }));
        expect(latestUser.orgRole).toBe('role_a');
        expect(latestUser.extraRoles).toEqual([]);
        expect(within(extras).queryByRole('button', { name: /Reviewer/ })).not.toBeInTheDocument();
    });
});

const GROUP: GroupFormData = {
    id: 'g1', name: 'Team', description: '', permissions: ['p1'], roles: ['r1'], organizationId: 'o1', allowedAgentTypes: [], orgRole: 'member',
    perUserCostLimit: '', perUserImageLimits: EMPTY_IMAGE_LIMITS_INPUT,
};
let latestGroup: GroupFormData = GROUP;

function GroupHarness({ isPlatformAdmin }: { isPlatformAdmin: boolean }) {
    const [groupData, setGroupData] = useState(GROUP);
    latestGroup = groupData;
    return (
        <GroupModal open onClose={() => {}} showEditGroup groupData={groupData} setGroupData={setGroupData} organizations={[]}
            permissions={[{ id: 'p1', name: 'Raw permission' }] as never} roles={[{ id: 'r1', name: 'Server role', permissions: [] }] as never}
            isFullAdmin isPlatformAdmin={isPlatformAdmin} onSubmitAdd={() => {}} onSubmitUpdate={() => {}} t={t} />
    );
}

describe('group modal: roles', () => {
    it('offers the custom roles in the main role and the additional roles', async () => {
        stubRoleServer();
        renderWithClient(<GroupHarness isPlatformAdmin={false} />);
        const extras = await extrasGroup();
        expect(within(extras).getByRole('button', { name: /Archivist/ })).toBeInTheDocument();
        expect(within(extras).queryByRole('button', { name: /Organisation admin/ })).not.toBeInTheDocument();
        const main = screen.getByRole('combobox', { name: 'Main role' });
        expect(within(main).getByRole('option', { name: 'Reviewer' })).toBeInTheDocument();
        await userEvent.selectOptions(main, 'role_a');
        expect(latestGroup.orgRole).toBe('role_a');
        expect(latestGroup.extraRoles).toEqual([]);
    });

    it('hides the Advanced part (server roles, raw permissions) from anyone but a platform admin', async () => {
        stubRoleServer();
        renderWithClient(<GroupHarness isPlatformAdmin={false} />);
        await extrasGroup();
        expect(screen.queryByText('Advanced')).not.toBeInTheDocument();
        expect(screen.queryByText('Raw permission')).not.toBeInTheDocument();
    });

    it('shows the Advanced part, collapsed, to a platform admin', async () => {
        stubRoleServer();
        renderWithClient(<GroupHarness isPlatformAdmin />);
        await extrasGroup();
        const toggle = screen.getByRole('button', { name: /Advanced/ });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await userEvent.click(toggle);
        expect(screen.getByText('Raw permission')).toBeVisible();
        expect(screen.getByText('Server role')).toBeVisible();
    });
});

describe('role chips in a list row', () => {
    it('shows the main role and +N with the names of the additional roles', async () => {
        render(<RoleChips main="role_a" extras={['role_b', 'member', 'role_a']} names={{ role_a: 'Reviewer', role_b: 'Archivist' }} />);
        expect(screen.getByText('Reviewer')).toBeInTheDocument();
        const more = screen.getByText('+2');
        expect(more).toHaveAccessibleName('Also: Archivist, Member');
    });

    it('shows no +N for a person without additional roles', () => {
        render(<RoleChips main="member" />);
        expect(screen.getByText('Member')).toBeInTheDocument();
        expect(screen.queryByTestId('people-extra-roles')).not.toBeInTheDocument();
    });
});
