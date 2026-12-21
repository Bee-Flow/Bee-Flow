import { buildAccessSnapshot, type AccessSnapshot, type CompiledEntitlements, type Source } from '@/core/access';
import { compileEntitlements } from '@/core/access/model/entitlements';
import type { Entitlements, LicenseInfo } from '@/core/access/model/types';
import type { PermissionsResponse, User } from '@/core/auth/types';

import { complianceAccess } from './access';

const DPO: User = { id: 'u1', displayName: 'Dee', isAdmin: false, role: 'user', provider: 'local', orgRole: 'member' };

const perms = (permissions: string[]): PermissionsResponse => ({ permissions, groups: [], organizations: [], allowedAgentTypes: [] });

function ents(effective: string[], tier = 'enterprise'): Source<CompiledEntitlements> {
    const data: Entitlements = {
        mode: 'cloud',
        tier,
        superAdmin: false,
        degraded: false,
        ceiling: { core: ['compliance_hub_gdpr'], beta: [], integration: [] },
        effective: { core: effective, beta: [], integration: [] },
        reasons: {},
        registry: [],
    };
    return { state: 'ready', data: compileEntitlements(data) };
}

const LICENCE: Source<LicenseInfo> = { state: 'ready', data: { tier: 'enterprise', source: 'license_key', features: [], serverOverride: false } };

function snap(permissions: string[], entitlements: Source<CompiledEntitlements>): AccessSnapshot {
    return buildAccessSnapshot({ user: DPO, permissions: perms(permissions), entitlements, license: LICENCE });
}

describe('complianceAccess', () => {
    it('opens for admin_compliance with the capability', () => {
        expect(complianceAccess(snap(['admin_compliance'], ents(['compliance_hub_gdpr'])))).toEqual({ state: 'open' });
    });

    it('turns away a member without the permission, whatever the plan', () => {
        expect(complianceAccess(snap(['use_apps'], ents(['compliance_hub_gdpr'])))).toEqual({ state: 'denied' });
    });

    it('does not advertise a missing capability', () => {
        expect(complianceAccess(snap(['admin_compliance'], ents([], 'business')))).toEqual({ state: 'denied' });
    });

    it('waits for entitlements and keeps the hub hidden during an outage', () => {
        expect(complianceAccess(snap(['admin_compliance'], { state: 'loading', data: null }))).toEqual({ state: 'pending' });
        expect(complianceAccess(snap(['admin_compliance'], { state: 'unavailable', data: null }))).toEqual({ state: 'denied' });
    });
});
