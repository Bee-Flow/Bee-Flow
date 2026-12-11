import { act } from '@testing-library/react';
import { renderHookWithClient as renderHook } from '@/test/render';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubRoleServer } from './roleEditorsKit';
import useGroupActions from './useGroupActions';
import useUserActions from './useUserActions';
import type { AdminGroup, AdminUser } from './types';

const t = ((_k: string, fb?: string, params?: Record<string, unknown>) => (fb ?? _k).replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''))) as never;
const USER = { id: 'u1', username: 'ann', displayName: 'Ann', organizationId: 'o1', orgRole: 'member', groups: [] } as unknown as AdminUser;
const GROUP = { id: 'g1', name: 'Team', organizationId: 'o1', orgRole: 'member', permissions: [], roles: [] } as unknown as AdminGroup;

afterEach(() => { vi.unstubAllGlobals(); });

function userHook() {
    const setMessage = vi.fn();
    const { result } = renderHook(() => useUserActions({ loadData: async () => {}, setMessage, askConfirm: vi.fn(), t }));
    act(() => result.current.openEditUser(USER));
    return { result, setMessage };
}

function groupHook() {
    const setMessage = vi.fn();
    const { result } = renderHook(() => useGroupActions({ loadData: async () => {}, setMessage, askConfirm: vi.fn(), t }));
    act(() => result.current.openEditGroup(GROUP));
    return { result, setMessage };
}

describe('saving a user with additional roles', () => {
    it('saves the main role through the user, then the additional roles', async () => {
        const calls = stubRoleServer();
        const { result } = userHook();
        act(() => result.current.setUserData(p => ({ ...p, orgRole: 'role_b', extraRoles: ['role_a'] })));
        await act(() => result.current.handleUpdateUser());
        expect(calls.map(c => `${c.method} ${c.path}`)).toEqual(['PUT /auth/users/u1', 'PUT /auth/users/u1/org-roles']);
        expect(calls[0].body).toMatchObject({ orgRole: 'role_b' });
        expect(calls[0].body).not.toHaveProperty('extraRoles');
        expect(calls[1].body).toEqual({ roleIds: ['role_a'] });
        expect(result.current.showEditUser).toBe(false);
    });

    it('saves the additional roles first when an admin steps down (after that they may no longer)', async () => {
        const calls = stubRoleServer();
        const { result } = userHook();
        act(() => result.current.setUserData(p => ({ ...p, orgRole: 'member', extraRoles: ['role_b'] })));
        await act(() => result.current.handleUpdateUser({ confirmSelfDemotion: true }));
        expect(calls.map(c => `${c.method} ${c.path}`)).toEqual(['PUT /auth/users/u1/org-roles', 'PUT /auth/users/u1']);
        expect(calls[1].body).toMatchObject({ confirmSelfDemotion: true });
        expect(result.current.showEditUser).toBe(false);
    });

    it('saves nothing when an admin steps down and the additional roles are refused', async () => {
        const calls = stubRoleServer({ path: '/auth/users/u1/org-roles', code: 'role_not_grantable' });
        const { result } = userHook();
        act(() => result.current.setUserData(p => ({ ...p, extraRoles: ['role_b'] })));
        await act(() => result.current.handleUpdateUser({ confirmSelfDemotion: true }));
        expect(calls.map(c => c.path)).toEqual(['/auth/users/u1/org-roles']);
        expect(result.current.showEditUser).toBe(true);
    });

    it('leaves the additional roles alone when they were not changed', async () => {
        const calls = stubRoleServer();
        const { result } = userHook();
        await act(() => result.current.handleUpdateUser());
        expect(calls.map(c => c.path)).toEqual(['/auth/users/u1']);
    });

    it('keeps the form open and says why when the additional roles are refused', async () => {
        stubRoleServer({ path: '/auth/users/u1/org-roles', code: 'role_not_grantable' });
        const { result, setMessage } = userHook();
        act(() => result.current.setUserData(p => ({ ...p, extraRoles: ['role_a'] })));
        await act(() => result.current.handleUpdateUser());
        expect(result.current.showEditUser).toBe(true);
        expect(setMessage).toHaveBeenLastCalledWith({
            type: 'error',
            text: 'The user was saved, but the additional roles were not: You can only give roles whose permissions you hold yourself.',
        });
    });
});

describe('saving a group with additional roles', () => {
    it('saves the main role through the group, then the additional roles', async () => {
        const calls = stubRoleServer();
        const { result } = groupHook();
        act(() => result.current.setGroupData(p => ({ ...p, orgRole: 'role_a', extraRoles: ['role_b'] })));
        await act(() => result.current.handleUpdateGroup());
        expect(calls.map(c => `${c.method} ${c.path}`)).toEqual(['PUT /auth/groups/g1', 'PUT /auth/groups/g1/org-roles']);
        expect(calls[0].body).toMatchObject({ orgRole: 'role_a' });
        expect(calls[0].body).not.toHaveProperty('extraRoles');
        expect(calls[1].body).toEqual({ roleIds: ['role_b'] });
        expect(result.current.showEditGroup).toBe(false);
    });

    it('keeps the form open and names a refused additional role', async () => {
        stubRoleServer({ path: '/auth/groups/g1/org-roles', code: 'extra_role_limit' });
        const { result, setMessage } = groupHook();
        act(() => result.current.setGroupData(p => ({ ...p, extraRoles: ['role_b'] })));
        await act(() => result.current.handleUpdateGroup());
        expect(result.current.showEditGroup).toBe(true);
        expect(setMessage).toHaveBeenLastCalledWith({
            type: 'error',
            text: 'The group was saved, but the additional roles were not: That is more additional roles than allowed. Remove one first.',
        });
    });
});
