/** A missing or unresolved product is never advertised in the app. */
import { evaluateGate, type AccessSnapshot, type Gate } from '@/core/access';

export const COMPLIANCE_GATE: Gate = { perms: ['admin_compliance'], can: 'compliance_hub_gdpr' };

export type ComplianceAccess = { state: 'open' | 'pending' | 'denied' };

export function complianceAccess(snapshot: AccessSnapshot): ComplianceAccess {
    const gate = evaluateGate(COMPLIANCE_GATE, snapshot);
    if (gate.visible && !gate.locked) return { state: 'open' };
    return { state: gate.reason === 'pending' ? 'pending' : 'denied' };
}
