/**
 * The Compliance Center's home (web: ComplianceMobile, the hub's own phone
 * frame): "Compliance" with the last run and the open count under it, and
 * three views of one screen — Overview (scores,
 * attention, deadlines, reports, under a labelled run-now button), Frameworks and Registers (the rail's rows
 * with their counts). A section opens as its own screen.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useUserRefresh } from '@/shared/patterns';
import { Banner, Button, GroupedScroll, Segmented, useToast } from '@/shared/ui';

import { ComplianceFrame } from '../components/ComplianceFrame';
import { HomeOverview } from '../components/HomeOverview';
import { SectionRows } from '../components/SectionRows';
import { useRunAllChecks } from '../hooks/mutations';
import { useControls, useCounts, useFrameworks } from '../hooks/queries';
import { useComplianceAccess } from '../hooks/useComplianceAccess';
import { hubSubtitle } from '../model/counts';
import { sectionRoute } from '../model/navigation';

type View = 'overview' | 'frameworks' | 'registers';

function useCheckStatus(orgId?: string | null) {
    const query = useControls(orgId);
    const policy = query.isError ? null : query.data;
    const canRun = !orgId || Boolean(policy?.enabled && policy.frameworks.some((fw) => fw.active));
    return { canRun, policy, isError: query.isError, loading: query.isLoading, refresh: () => orgId ? query.refetch() : null };
}

function ControlsBanner({ gate, controls }: {
    gate: ReturnType<typeof useComplianceAccess>;
    controls: ReturnType<typeof useCheckStatus>;
}) {
    const t = useTranslation();
    const router = useRouter();
    const { policy, canRun, loading } = controls;
    const status = loading ? t('compliance.controls_loading', 'Reading check status…')
        : !policy ? t('compliance.controls_unknown', 'Could not verify access')
            : canRun ? t('compliance.controls_on', 'Checks on')
                : policy.enabled ? t('privacy_compliance.no_frameworks', 'No frameworks active')
                    : t('privacy_compliance.framework_paused', 'No checks are running. Registers, deadlines and retention continue.');

    return (
        <Banner
            tone={controls.isError ? 'warning' : 'info'}
            action={policy?.canManage ? (
                <Button
                    testID="compliance-manage"
                    size="sm"
                    label={t('privacy_compliance.manage', 'Manage settings')}
                    onPress={() => router.push(sectionRoute('frameworks'))}
                />
            ) : undefined}
        >
            {`${gate.organizationName || gate.organizationId} · ${status}`}
        </Banner>
    );
}

export function ComplianceScreen() {
    const t = useTranslation();
    const { toast } = useToast();
    const router = useRouter();
    const gate = useComplianceAccess();
    const counts = useCounts(gate.open);
    const frameworks = useFrameworks(gate.open);
    const run = useRunAllChecks();
    const controls = useCheckStatus(gate.organizationId);
    const policy = gate.organizationId ? controls.policy ?? null : undefined;
    const [view, setView] = useState<View>('overview');
    const enabled = new Set((frameworks.data?.frameworks ?? []).filter((f) => f.enabled).map((f) => f.id));

    const onRun = async () => {
        try {
            const result = await run.mutateAsync(undefined);
            const score = result.score === null ? '' : ` · ${result.score}/100`;
            toast(`${t('compliance.toast_scan_complete', 'Compliance scan complete')}${score}`, 'success');
        } catch (err) {
            toast(describeError(err).message || t('compliance.toast_scan_failed', 'Scan failed — see server logs'), 'error');
        }
    };

    const segments = [
        { value: 'overview' as const, label: t('compliance.mob_seg_overview', 'Overview') },
        { value: 'frameworks' as const, label: t('compliance.mob_seg_frameworks', 'Frameworks') },
        { value: 'registers' as const, label: t('compliance.mob_seg_registers', 'Registers') },
    ];

    const refresh = useUserRefresh(() => Promise.all([counts.refetch(), frameworks.refetch(), controls.refresh()]));

    return (
        <ComplianceFrame
            title={gate.combined ? t('admin_shell.privacy_compliance', 'Privacy & Compliance') : t('settings.compliance', 'Compliance')}
            subtitle={hubSubtitle(counts.data, t) ?? undefined}
            gate={gate}
        >
            <GroupedScroll refresh={refresh}>
                <Segmented
                    fullWidth
                    options={segments}
                    value={view}
                    onChange={setView}
                    accessibilityLabel={t('compliance.mob_views_aria', 'Compliance views')}
                />
                {view === 'overview' ? (
                    <>
                        {gate.organizationId ? (
                            <ControlsBanner gate={gate} controls={controls} />
                        ) : null}
                        {controls.canRun ? <Button
                            testID="compliance-run"
                            label={run.isPending ? t('compliance.running', 'Running...') : t('compliance.run_now', 'Run checks now')}
                            iconName="Play"
                            variant="secondary"
                            loading={run.isPending}
                            disabled={run.isPending}
                            fullWidth
                            onPress={() => void onRun()}
                        /> : null}
                        {gate.combined ? (
                            <Button
                                label={t('settings.privacy_shield', 'Privacy Shield')}
                                iconName="Shield"
                                variant="secondary"
                                onPress={() => router.push('/org/shield')}
                                fullWidth
                            />
                        ) : null}
                        <HomeOverview counts={counts.data} enabled={enabled} policy={policy} />
                    </>
                ) : null}
                {view === 'frameworks' ? <SectionRows groups={['frameworks']} counts={counts.data} enabled={enabled} policy={policy} /> : null}
                {view === 'registers' ? <SectionRows groups={['registers', 'admin']} counts={counts.data} enabled={enabled} policy={policy} showTitles /> : null}
            </GroupedScroll>
        </ComplianceFrame>
    );
}
