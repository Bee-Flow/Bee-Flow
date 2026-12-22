import { useMemo } from 'react';
import { useLicenseContext } from '../licensing/LicenseContext';
import { useEntitlements } from '../licensing/EntitlementsContext';
import { complianceAvailable, homeShieldEnabled } from '../licensing/privacyCompliance';
import type { LessonUser, HasFeature } from '../../api/lessons.types';

// The shield is a policy switch, independent of the licence catalogue.
// A personal account can use personal protection without an organisation.
export function useLessonFeatures(user: LessonUser | null | undefined): HasFeature {
    const { hasFeature } = useLicenseContext();
    const access = useEntitlements();
    const orgId = user?.organizationId ?? user?.orgId;
    const shield = !orgId || homeShieldEnabled(access, { organizationId: String(orgId) });
    const compliance = complianceAvailable(access);
    return useMemo(() => Object.assign(
        (feature: string) => feature === 'compliance_hub_gdpr' ? compliance : hasFeature(feature),
        { shield },
    ), [hasFeature, compliance, shield]);
}
