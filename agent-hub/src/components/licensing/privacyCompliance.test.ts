import { describe, expect, it } from 'vitest';
import { canManageHomeShield, homeShieldEnabled } from './privacyCompliance';

const admin = { organizationId: 'home', isHomeOrgAdmin: true };
const access = {
    loading: false, degraded: false, error: null, can: () => false,
    privacyShieldOrgId: null, privacyShieldManageOrgId: 'home',
};

describe('Privacy Shield management access', () => {
    it('keeps management available without opening active-only features', () => {
        expect(canManageHomeShield(access, admin)).toBe(true);
        expect(homeShieldEnabled(access, admin)).toBe(false);
        expect(canManageHomeShield(access, { ...admin, isHomeOrgAdmin: false })).toBe(false);
        expect(canManageHomeShield(access, { ...admin, organizationId: 'other' })).toBe(false);
    });

    it('only uses the legacy active-org fact if the server omitted the new field', () => {
        const active = { ...access, privacyShieldOrgId: 'home' };
        expect(canManageHomeShield({ ...active, privacyShieldManageOrgId: undefined }, admin)).toBe(true);
        expect(canManageHomeShield({ ...active, privacyShieldManageOrgId: null }, admin)).toBe(false);
        expect(homeShieldEnabled({ ...active, privacyShieldManageOrgId: null }, admin)).toBe(true);
    });

    it.each([{ loading: true }, { degraded: true }, { error: 'offline' }])('refuses uncertain entitlement data %o', state => {
        expect(canManageHomeShield({ ...access, ...state }, admin)).toBe(false);
    });
});
