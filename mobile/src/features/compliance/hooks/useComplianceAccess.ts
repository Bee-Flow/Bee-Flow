import { canEditOrgShield, useAccess } from '@/core/access';

import { complianceAccess, type ComplianceAccess } from '../model/access';

export interface ComplianceGate {
    access: ComplianceAccess;
    open: boolean;
    combined: boolean;
    organizationId?: string | null;
    organizationName?: string | null;
}

export function useComplianceAccess(): ComplianceGate {
    const snapshot = useAccess();
    const access = complianceAccess(snapshot);
    const open = access.state === 'open';
    return {
        access, open, combined: open && canEditOrgShield(snapshot),
        organizationId: open ? snapshot.organizationId : null,
        organizationName: open && snapshot.organization?.id === snapshot.organizationId ? snapshot.organization.name : null,
    };
}
