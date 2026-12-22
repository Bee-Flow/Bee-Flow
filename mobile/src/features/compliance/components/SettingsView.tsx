/**
 * Compliance settings (web: pages/SettingsPage + settings/*): the facts every
 * framework reads, one group per framework. A group whose framework is off is
 * folded behind one switch, as the web folds it. The SaveBar sends only the
 * changed columns; before setup is finished the first save also stamps it
 * (POST /settings/onboarded — the web's setup card), and the scan runs.
 * Back with changed columns asks before dropping them.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useConfirm, useConfirmLeave, useUserRefresh } from '@/shared/patterns';
import { Banner, ErrorState, Group, GroupedScroll, LoadingState, SaveBar, ToggleRow, useToast } from '@/shared/ui';

import { SettingInput } from './SettingInput';
import { useFrameworkRelevance, useSaveComplianceSettings } from '../hooks/mutations';
import { useComplianceSettings, useControls, useFrameworks, useOrgUsers } from '../hooks/queries';
import { useComplianceAccess } from '../hooks/useComplianceAccess';
import { labelText } from '../model/fields';
import { contactCount, normaliseSettings, settingsErrors, settingsPatch, type SettingsForm } from '../model/settings';
import { settingsAccess } from '../model/settingsAccess';
import { SETTING_GROUPS, type SettingField } from '../model/settingsFields';

const RETENTION_FIELD = SETTING_GROUPS.flatMap((group) => group.fields).find((field) => field.name === 'default_retention_days')!;
const ROW_KINDS = new Set(['toggle', 'stamp', 'contacts']);

function settingsDraft(stored: Readonly<Record<string, unknown>> | undefined, edits: SettingsForm) {
    const base = normaliseSettings(stored);
    const wasOn = stored?.memory_retention_enabled === true;
    const form: SettingsForm = { ...base, memory_retention_enabled: wasOn, ...edits };
    const patch = settingsPatch(base, form);
    if (form.memory_retention_enabled !== wasOn) patch.memory_retention_enabled = form.memory_retention_enabled;
    const errors = settingsErrors(form);
    const editingRetention = 'memory_retention_enabled' in patch || 'default_retention_days' in patch;
    const invalidRetention = editingRetention && errors.includes('default_retention_days');
    const invalid = errors.some((name) => name !== 'default_retention_days' || editingRetention);
    return { form, patch, editingRetention, invalidRetention, invalid };
}

function useSettingsForm() {
    const settings = useComplianceSettings(true);
    const gate = useComplianceAccess();
    const controls = useControls(gate.organizationId);
    const frameworks = useFrameworks(true);
    const users = useOrgUsers(true);
    const refresh = useUserRefresh(() => Promise.all([
        settings.refetch(), frameworks.refetch(), gate.organizationId ? controls.refetch() : undefined,
    ]));
    const [edits, setEdits] = useState<SettingsForm>({});
    const [showOff, setShowOff] = useState(false);
    const verified = controls.isError ? null : controls.data ?? null;
    const access = settingsAccess(verified, !gate.organizationId);
    const { form, patch, editingRetention, invalidRetention, invalid } = settingsDraft(settings.data, access.editable(edits));
    const admin = verified?.canManage === true;
    const fwList = frameworks.data?.frameworks ?? [];
    const isOn = (id: string) => verified?.frameworks.find((fw) => fw.id === id)?.enabled
        ?? fwList.some((fw) => fw.id === id && fw.enabled);
    const groups = access.groups.filter((g) => g.id === 'general' || showOff || isOn(g.framework));
    const hasPaused = access.groups.some((g) => g.id !== 'general' && !isOn(g.framework));
    return {
        settings, gate, controls, users, refresh, setEdits, showOff, setShowOff, access, form, patch,
        editingRetention, invalidRetention, invalid, admin, fwList, groups, hasPaused,
    };
}

export function SettingsView() {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const confirm = useConfirm();
    const save = useSaveComplianceSettings();
    const relevance = useFrameworkRelevance();
    const {
        settings, gate, controls, users, refresh, setEdits, showOff, setShowOff, access, form, patch,
        editingRetention, invalidRetention, invalid, admin, fwList, groups, hasPaused,
    } = useSettingsForm();
    useConfirmLeave(Object.keys(patch).length > 0);

    if (settings.isLoading || controls.isLoading) return <LoadingState />;
    if (gate.organizationId && controls.isError) return <ErrorState error={controls.error} onRetry={() => void controls.refetch()} />;
    if (settings.isError || !settings.data) return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;
    const stored = settings.data;
    const onboarded = Boolean(stored.onboarded_at);

    const onSave = async () => {
        try {
            const update = { ...patch };
            if (editingRetention && form.memory_retention_enabled === true) {
                const days = Number(form.default_retention_days);
                if (!admin || invalidRetention) return;
                const accepted = await confirm({
                    title: t('compliance.retention_confirm', 'Confirm automated memory deletion'),
                    message: [
                        gate.organizationName || gate.organizationId,
                        t('compliance.retention_confirm_detail', 'Stored memories without their own deadline can be deleted after {n} days. Permanently deleted memories cannot be recovered.', { n: days }),
                    ].filter(Boolean).join('\n'),
                    confirmLabel: t('compliance.retention_confirm_action', 'Confirm deletion policy'),
                });
                if (!accepted) return;
                update.confirm_memory_retention = true;
                update.default_retention_days = days;
                update.memory_retention_enabled = true;
            }
            await save.mutateAsync({ patch: update, onboarded });
            setEdits({});
            toast(t('privacy_compliance.framework_saved', 'Settings saved'), 'success');
        } catch (err) {
            toast(describeError(err).message || t('compliance.toast_settings_failed', 'Could not save settings'), 'error');
        }
    };
    const onRelevance = (field: SettingField, next: string) =>
        relevance.mutateAsync({ id: field.name, relevance: next }).catch((err: unknown) => toast(describeError(err).message, 'error'));

    const input = (field: SettingField) => {
        if (field.dependsOn && form[field.dependsOn] !== true) return null;
        const node = (
            <SettingInput
                key={field.name}
                field={field}
                value={form[field.name]}
                onChange={(next) => setEdits((prev) => ({ ...prev, [field.name]: next }))}
                users={users.data ?? []}
                relevance={fwList.find((f) => f.id === field.name)?.relevance ?? null}
                onRelevance={(next) => void onRelevance(field, next)}
                contacts={contactCount(stored, field.name)}
            />
        );
        return ROW_KINDS.has(field.kind) ? node : <View key={field.name} style={styles.inset}>{node}</View>;
    };

    return (
        <>
            <GroupedScroll refresh={refresh} keyboardShouldPersistTaps="handled">
                {onboarded ? null : <Banner tone="info">{t('compliance.setup_finish', 'Finish setup and run the first scan')}</Banner>}
                {admin ? (
                    <Group title={t('compliance.retention_title', 'Automated memory deletion')}>
                        <ToggleRow
                            label={t('compliance.retention_switch', 'Delete stored memories automatically')}
                            description={form.memory_retention_enabled ? undefined : t('compliance.retention_inactive', 'Deletion based on this retention window is off. Existing memory deadlines still apply.')}
                            testID="setting-memory_retention_enabled"
                            value={form.memory_retention_enabled === true}
                            onValueChange={(next) => setEdits((prev) => ({ ...prev, memory_retention_enabled: next }))}
                        />
                        {input(RETENTION_FIELD)}
                    </Group>
                ) : null}
                {groups.map((g) => (
                    <Group key={g.id} title={labelText(g.title, t)} footer={labelText(g.description, t)}>
                        {g.fields.filter((field) => field !== RETENTION_FIELD).map(input)}
                        {g.id === 'cra' && !access.canPublish ? (
                            <Banner tone="info">{t('compliance.set_security_txt_host_only', 'Only the organisation designated to manage this host can publish security.txt.')}</Banner>
                        ) : null}
                    </Group>
                ))}
                {hasPaused ? (
                    <Group>
                        <ToggleRow
                            testID="settings-show-off"
                            label={t('privacy_compliance.off_settings', 'Show settings for paused frameworks')}
                            value={showOff}
                            onValueChange={setShowOff}
                        />
                    </Group>
                ) : null}
            </GroupedScroll>
            <SaveBar
                dirty={Object.keys(patch).length > 0 || !onboarded}
                saving={save.isPending}
                blockedReason={invalidRetention ? t('compliance.retention_minimum', 'Enter at least 60 days to turn on automated deletion.') : invalid ? t('mobile.compliance.settings_invalid', 'Check the numbers and the dates (YYYY-MM-DD).') : null}
                onSave={() => void onSave()}
                onDiscard={() => setEdits({})}
            />
        </>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({ inset: { paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.sm } });
