import { useEntitlements, type EntitlementsValue } from './EntitlementsContext';
import { homeOrgIdOf, isHomeOrgAdmin, isPlatformAdmin } from '@/utils/adminAccess';

type Viewer = Readonly<Record<string, unknown>> | null | undefined;
type Access = Pick<EntitlementsValue, 'loading' | 'degraded' | 'error' | 'can' | 'privacyShieldOrgId'>;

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

// The operator can provision an inactive organisation from the server.
// A tenant sees only the product already in use at their home organisation.
export function useCanManageShield(user: Viewer): boolean {
    const access = useEntitlements();
    return isPlatformAdmin(user) || (isHomeOrgAdmin(user) && homeShieldEnabled(access, user));
}
