import { act } from '@testing-library/react';
import { renderHookWithClient as renderHook } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';
import useUserActions from './useUserActions';
import type { AdminUser } from './types';

function editForm(user: AdminUser) {
    const { result } = renderHook(() => useUserActions({
        loadData: async () => {}, setMessage: vi.fn(), askConfirm: vi.fn(), t: ((_k: string, fb?: string) => fb ?? _k) as never,
    }));
    act(() => result.current.openEditUser(user));
    return result.current.userData;
}

describe('useUserActions: which accounts get the work-account fields', () => {
    it('an account its identity provider made gets the permission, not a password field', () => {
        const form = editForm({ id: 'nc_org_ann', provider: 'nextcloud_connector', auto_provisioned: true, passwordSignInAllowed: true, passwordSet: false } as AdminUser);
        expect(form.workAccount).toEqual({ passwordSet: false });
        expect(form.passwordSignInAllowed).toBe(true);
    });

    it('a local account a provider was linked to stays a password account', () => {
        const form = editForm({ id: 'founder', provider: 'nextcloud_connector', auto_provisioned: false, passwordSet: true } as AdminUser);
        expect(form.workAccount).toBeUndefined();
        expect(form.passwordSignInAllowed).toBeUndefined();
    });

    it('a local account is a password account', () => {
        expect(editForm({ id: 'anna', provider: null } as AdminUser).workAccount).toBeUndefined();
        expect(editForm({ id: 'bob', provider: 'local' } as AdminUser).workAccount).toBeUndefined();
    });
});
