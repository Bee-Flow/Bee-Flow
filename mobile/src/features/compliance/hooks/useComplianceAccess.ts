import { canEditOrgShield, hasOrgShield, useAccess } from '@/core/access';

import { complianceAccess, type ComplianceAccess } from '../model/access';

export interface ComplianceGate {
    access: ComplianceAccess;
    open: boolean;
    combined: boolean;
}

export function useComplianceAccess(): ComplianceGate {
    const snapshot = useAccess();
    const access = complianceAccess(snapshot);
    const open = access.state === 'open';
    return { access, open, combined: open && hasOrgShield(snapshot) && canEditOrgShield(snapshot) };
}
