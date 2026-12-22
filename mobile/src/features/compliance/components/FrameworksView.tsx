/** Manage the home organisation or use standalone framework controls without an organisation. */

import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useConfirm, useUserRefresh } from '@/shared/patterns';
import { ErrorState, Group, GroupedScroll, LoadingState, ToggleRow, useToast } from '@/shared/ui';

import { PolicySwitches } from './PolicySwitches';
import type { Framework } from '../api/readers';
import { useToggleFramework } from '../hooks/mutations';
import { useControls, useFrameworks } from '../hooks/queries';
import { useComplianceAccess } from '../hooks/useComplianceAccess';
import { formatDate } from '../hooks/useFormatter';

function describe(fw: Framework, t: ReturnType<typeof useTranslation>): string {
    if (fw.locked) return t('compliance.fw_toast_locked', 'This framework is not included in your plan');
    const parts: string[] = [fw.enabled ? t('compliance.fw_enabled', 'Enabled') : t('compliance.fw_candidates', 'Candidates')];
    if (fw.score !== null) parts.push(String(fw.score));
    const since = formatDate(fw.in_force_since);
    if (since) parts.push(t('compliance.fw_in_force_since', 'in force since {date}', { date: since }));
    return parts.join(' · ');
}

export function FrameworksView() {
    const t = useTranslation();
    const { toast } = useToast();
    const confirm = useConfirm();
    const gate = useComplianceAccess();
    const controls = useControls(gate.organizationId);
    const frameworks = useFrameworks(true);
    const toggle = useToggleFramework();
    const refresh = useUserRefresh(() => Promise.all([frameworks.refetch(), gate.organizationId ? controls.refetch() : null]));

    const onToggle = async (fw: Framework, enabled: boolean) => {
        const name = fw.name_key ? t(fw.name_key, fw.id) : fw.id;
        if (!enabled) {
            const ok = await confirm({
                title: `${t('compliance.fw_disable', 'Disable')} · ${name}`,
                message: t('mobile.compliance.fw_disable_message', 'Its checks stop running and its registers leave the hub. The records stay; enabling it again brings them back.'),
                confirmLabel: t('compliance.fw_disable', 'Disable'),
            });
            if (!ok) return;
        }
        try {
            await toggle.mutateAsync({ id: fw.id, enabled });
        } catch (err) {
            toast(describeError(err).message || t('compliance.fw_toast_failed', 'Could not update the framework'), 'error');
        }
    };

    if (frameworks.isLoading || controls.isLoading) return <LoadingState />;
    if (gate.organizationId) {
        if (!controls.data || controls.isError) return <ErrorState error={controls.error} onRetry={() => void controls.refetch()} />;
        return (
            <GroupedScroll refresh={refresh}>
                <PolicySwitches controls={controls.data} names={frameworks.data?.frameworks ?? []} orgName={gate.organizationName} />
            </GroupedScroll>
        );
    }
    if (frameworks.isError || !frameworks.data) return <ErrorState error={frameworks.error} onRetry={() => void frameworks.refetch()} />;
    return (
        <GroupedScroll refresh={refresh}>
            <Group footer={t('compliance.fw_candidates_hint', 'not enabled yet — enabling a framework adds checks, registers and calendar dates')}>
                {frameworks.data.frameworks.map((fw) => (
                    <ToggleRow
                        key={fw.id}
                        testID={`framework-toggle-${fw.id}`}
                        label={fw.name_key ? t(fw.name_key, fw.id) : fw.id}
                        description={describe(fw, t)}
                        value={fw.enabled}
                        disabled={fw.core || Boolean(fw.locked) || toggle.isPending}
                        onValueChange={(next) => void onToggle(fw, next)}
                    />
                ))}
            </Group>
        </GroupedScroll>
    );
}
