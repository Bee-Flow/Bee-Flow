/** One reviewed, versioned change at a time. An off policy remains editable. */
import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useConfirm } from '@/shared/patterns';
import { Banner, Group, ToggleRow, useToast } from '@/shared/ui';

import type { ComplianceControls, ControlChange } from '../api/controls';
import type { Framework } from '../api/readers';
import { useSaveControls } from '../hooks/mutations';

type Control = ComplianceControls['frameworks'][number];
type Props = { controls: ComplianceControls; names: Framework[]; orgName?: string | null };

export function PolicySwitches({ controls, names, orgName }: Props) {
    const t = useTranslation();
    const confirm = useConfirm();
    const { toast } = useToast();
    const save = useSaveControls();
    const { organizationId, enabled, revision, frameworks, canManage } = controls;
    const org = orgName || organizationId;
    const disabled = !canManage || save.isPending;
    const label = (item: Control) => {
        const name = names.find((entry) => entry.id === item.id);
        if (item.id === 'custom') return t('compliance.fw_custom_name', 'Custom frameworks');
        const fallback = name?.name || item.regulation || item.id;
        return name?.name_key ? t(name.name_key, fallback) : fallback;
    };
    const state = (on: boolean) => on ? t('common.on', 'On') : t('common.off', 'Off');
    const onMessage = t('compliance.controls_active_impact', 'Enabled frameworks can run checks. Scores update after a new assessment.');
    const offMessage = t('compliance.controls_paused_impact', 'Checks and suggested fixes are paused. Registers, deadlines, and retention continue.');

    async function apply(body: ControlChange, title: string, message: string, caution: boolean) {
        const draft = !enabled && !body.enabled;
        if (disabled || !await confirm({
            title, message, tone: caution ? 'destructive' : 'primary',
            confirmLabel: draft ? t('privacy_compliance.save_draft', 'Save draft') : t('privacy_compliance.apply_changes', 'Apply changes'),
        })) return;
        try {
            await save.mutateAsync({ orgId: organizationId, body });
            toast(t('privacy_compliance.framework_saved', 'Settings saved'), 'success');
        } catch (error) {
            const conflict = error && typeof error === 'object' && 'status' in error && error.status === 409;
            toast(conflict ? t('compliance.controls_conflict', 'Settings changed since you opened them. Review the refreshed settings before saving.')
                : describeError(error).message, 'error');
        }
    }

    function changeModule(next: boolean) {
        const selected = frameworks.filter((fw) => !fw.locked && fw.draft !== undefined)
            .map((fw) => `${label(fw)} · ${state(fw.draft === true)}`).join('\n');
        const title = next ? t('privacy_compliance.resume_for', 'Resume checks for {org}?', { org })
            : t('privacy_compliance.pause_checks_for', 'Pause checks for {org}?', { org });
        const message = next ? [onMessage, selected].filter(Boolean).join('\n') : offMessage;
        void apply({ enabled: next, revision }, title, message, !next);
    }

    function changeFramework(fw: Control, next: boolean) {
        if (fw.locked) return;
        const framework = label(fw);
        const title = next ? t('privacy_compliance.framework_on', 'Enable checks for {framework}?', { framework })
            : t('privacy_compliance.framework_off', 'Pause checks for {framework}?', { framework });
        const impact = next ? onMessage : t('privacy_compliance.framework_pause_effect', 'A shared check may still run for another active framework. Registers, deadlines and saved results stay available.');
        const message = enabled ? impact : t('privacy_compliance.framework_draft', 'Save the choice for {framework} as a draft. It will apply when checks resume.', { framework });
        void apply({ revision, enabled, frameworks: { [fw.id]: next } }, title, `${org}\n${message}`, enabled && !next);
    }

    function describe(fw: Control) {
        if (fw.locked === 'not_granted') return t('compliance.controls_not_granted', 'This framework has not been granted to your organisation.');
        if (fw.locked) return t('privacy_compliance.not_in_plan', 'Not included in this plan');
        if (fw.draft === undefined) return undefined;
        return t('compliance.controls_draft_difference', 'Saved setting: {saved}. Draft: {draft}.', { saved: state(fw.saved === true), draft: state(fw.draft) });
    }

    return (
        <>
            <Group title={org}>
                <ToggleRow
                    testID="compliance-enabled"
                    label={t('compliance.controls_switch', 'Run Compliance checks')}
                    description={t('compliance.controls_module_help', 'Turning this off pauses scheduled and manual checks, chat monitoring and suggested fixes. Registers, deadlines and retention stay active.')}
                    value={enabled}
                    disabled={disabled}
                    onValueChange={changeModule}
                />
            </Group>
            {!enabled ? <Banner tone="info">{t('compliance.controls_dormant', 'Changes to frameworks are saved as a draft while checks are paused.')}</Banner> : null}
            <Group title={t('compliance.rail_group_frameworks', 'Frameworks')}>
                {frameworks.filter((fw) => canManage || !fw.locked).map((fw) => (
                    <ToggleRow
                        key={fw.id}
                        testID={`framework-toggle-${fw.id}`}
                        label={label(fw)}
                        description={describe(fw)}
                        disabled={disabled || !!fw.locked}
                        value={fw.enabled}
                        onValueChange={(next) => changeFramework(fw, next)}
                    />
                ))}
            </Group>
        </>
    );
}
