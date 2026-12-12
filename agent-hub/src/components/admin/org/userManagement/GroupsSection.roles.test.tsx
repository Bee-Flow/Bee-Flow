import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import GroupsSection from './GroupsSection';
import type { AdminGroup } from './types';

const GROUPS = [
    { id: 'g1', name: 'Finance', organizationId: 'o1', orgRole: 'role_a', permissions: [] },
    { id: 'g2', name: 'Support', organizationId: 'o1', orgRole: 'member', permissions: [] },
] as unknown as AdminGroup[];

afterEach(cleanup);

describe('GroupsSection role chips', () => {
    it('shows each group main role and +N for its additional roles', () => {
        render(
            <GroupsSection groups={GROUPS} organizations={[{ id: 'o1', name: 'Acme' }] as never} users={[]} canManageUsers
                roleDisplay={{ names: { role_a: 'Reviewer', role_b: 'Archivist' }, userExtras: {}, groupExtras: { g1: ['role_b', 'member'] } }}
                onAddGroup={() => {}} onEditGroup={() => {}} onDeleteGroup={() => {}} />,
        );
        const [finance, support] = screen.getAllByTestId('group-roles');
        expect(within(finance).getByText('Reviewer')).toBeInTheDocument();
        expect(within(finance).getByText('+2')).toHaveAccessibleName('Also: Archivist, Member');
        expect(within(support).getByText('Member')).toBeInTheDocument();
        expect(within(support).queryByText(/^\+/)).not.toBeInTheDocument();
    });
});
