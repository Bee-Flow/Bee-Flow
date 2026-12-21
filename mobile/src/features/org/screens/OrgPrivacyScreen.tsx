/**
 * Exercise data rights regardless of plan. Personal defaults apply only to
 * unbound accounts. For a member, the organisation policy wins, followed by
 * any explicit personal policy the member had enabled.
 */

import React, { useState } from 'react';

import { can, hasOrgShield, holds, useAccess } from '@/core/access';
import { describeError } from '@/core/api/errors';
import { useAuth } from '@/core/auth/AuthProvider';
import { useTranslation } from '@/core/i18n';
import { useUserRefresh } from '@/shared/patterns';
import { GroupedScroll, LoadingState, Screen, ScreenHeader, Banner, useToast } from '@/shared/ui';

import { CategorySheet } from '../components/CategorySheet';
import { DataRightsGroup } from '../components/DataRightsGroup';
import { DetectionGroups } from '../components/DetectionGroups';
import { DsrRequestsGroup } from '../components/DsrRequestsGroup';
import { OrgShieldGroup } from '../components/OrgShieldGroup';
import { ShieldBanners } from '../components/ShieldBanners';
import { YourShieldGroup } from '../components/YourShieldGroup';
import { useSaveUserShield } from '../hooks/mutations';
import { useDsrRequests, useGuardStatus, useOrgShield, useUserShield } from '../hooks/queries';
import type { UserShield } from '../model/types';

function usePrivacyVisibility() {
    const { user } = useAuth();
    const access = useAccess();
    const canAdminCompliance = holds(access, 'admin_compliance') && can(access, 'compliance_hub_gdpr');
    const orgId = user?.organizationId;
    const showOrg = hasOrgShield(access) && access.organizationId === orgId;
    const readPersonal = !!user && (!orgId || (!showOrg && access.entitlementsState === 'ready'));
    const shield = useUserShield(readPersonal);
    const showPersonal = readPersonal && (!orgId || (!!shield.data?.enabled && !shield.data.implicitDefault));
    return { canAdminCompliance, orgId, showOrg, readPersonal, shield, showPersonal };
}

function usePrivacyData() {
    const { canAdminCompliance, orgId, showOrg, readPersonal, shield, showPersonal } = usePrivacyVisibility();
    const guard = useGuardStatus(showPersonal);
    const orgShield = useOrgShield(showOrg ? orgId ?? null : null);
    const dsr = useDsrRequests(canAdminCompliance);
    const refresh = useUserRefresh(() => Promise.all([
        readPersonal && shield.refetch(), showPersonal && guard.refetch(),
        showOrg && orgShield.refetch(), canAdminCompliance && dsr.refetch(),
    ]));

    return { canAdminCompliance, showOrg, showPersonal, shield, guard, orgShield, dsr, refresh };
}

export function OrgPrivacyScreen() {
    const t = useTranslation();
    const { toast } = useToast();
    const { canAdminCompliance, showOrg, showPersonal, shield, guard, orgShield, dsr, refresh } = usePrivacyData();
    const [categorySheet, setCategorySheet] = useState(false);
    const save = useSaveUserShield({ onSaved: () => toast(t('mobile.org.privacy_saved', 'Privacy settings saved'), 'success') });

    const current = showPersonal ? shield.data : null;
    const patch = (changes: Partial<UserShield>) => {
        if (!current) return;
        save.mutate({ ...current, ...changes });
    };

    return (
        <Screen edges={['top']} inset>
            <ScreenHeader
                title={t('mobile.org.your_privacy', 'Your privacy settings')}
                subtitle={t('mobile.org.privacy_subtitle', 'What leaves your device, and what does not')}
            />

            <GroupedScroll refresh={refresh}>
                {showPersonal ? <ShieldBanners
                    saveError={save.isError ? save.error : null}
                    guard={guard.data}
                    shield={current}
                /> : null}

                {!showPersonal ? null : shield.isLoading ? (
                    <LoadingState label={t('mobile.org.privacy_loading', 'Reading your privacy settings')} />
                ) : shield.isError ? (
                    <Banner tone="error">{describeError(shield.error).message}</Banner>
                ) : current ? (
                    <>
                        <YourShieldGroup shield={current} onChange={patch} />
                        <DetectionGroups
                            shield={current}
                            onChange={patch}
                            onPickCategories={() => setCategorySheet(true)}
                        />
                    </>
                ) : null}

                {showOrg && orgShield.data?.enabled ? <OrgShieldGroup shield={orgShield.data} /> : null}
                <DataRightsGroup />
                {canAdminCompliance ? (
                    <DsrRequestsGroup requests={dsr.data} loading={dsr.isLoading} />
                ) : null}
            </GroupedScroll>

            {showPersonal ? <CategorySheet
                visible={categorySheet}
                onClose={() => setCategorySheet(false)}
                selected={current?.piiDetectionCategories ?? []}
                saving={save.isPending}
                onSave={(categories) => {
                    patch({ piiDetectionCategories: categories });
                    setCategorySheet(false);
                }}
            /> : null}
        </Screen>
    );
}
