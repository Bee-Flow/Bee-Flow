import { useEntitlements, type EntitlementsValue } from './EntitlementsContext';
import { homeOrgIdOf, isHomeOrgAdmin, isPlatformAdmin } from '@/utils/adminAccess';

type Viewer = Readonly<Record<string, unknown>> | null | undefined;
type Access = Pick<EntitlementsValue, 'loading' | 'degraded' | 'error' | 'can' | 'privacyShieldOrgId' | 'privacyShieldManageOrgId'>;

// Permissions still apply independently on each screen. Never advertise
// a product while the effective capabilities are unknown.
export function complianceAvailable(access: Access): boolean {
    return !access.loading && !access.degraded && !access.error && access.can('compliance_hub_gdpr');
}

export function useComplianceAvailable(): boolean {
    return complianceAvailable(useEntitlements());
}

export function homeShieldEnabled(access: Access, user: Viewer): boolean {
    return !!access.privacyShieldOrgId && !access.loading && !access.degraded && !access.error
        && access.privacyShieldOrgId === homeOrgIdOf(user);
}

/** A missing field is an older server. An explicit null is a refusal. */
export function canManageHomeShield(access: Access, user: Viewer): boolean {
    if (access.loading || access.degraded || access.error) return false;
    if (!isHomeOrgAdmin(user) && !isPlatformAdmin(user)) return false;
    if (access.privacyShieldManageOrgId === undefined) return homeShieldEnabled(access, user);
    return !!access.privacyShieldManageOrgId && access.privacyShieldManageOrgId === homeOrgIdOf(user);
}

// Platform administrators also have a separate, explicitly scoped picker.
export function useCanManageShield(user: Viewer): boolean {
    const access = useEntitlements();
    return isPlatformAdmin(user) || canManageHomeShield(access, user);
}
