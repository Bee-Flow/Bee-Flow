/**
 * Your voice profile. Renders nothing unless the server says the feature can
 * be used (and nothing while that is still unknown), so nobody sees a
 * biometric feature that cannot work for them. The group stays for someone who
 * already has a profile, so they can always remove it.
 */

import React, { useState } from 'react';

import { useTranslation, currentLocale } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { useToast, ConfirmSheet, Group, Icon, SettingRow } from '@/shared/ui';

import { EnrolSheet } from './EnrolSheet';
import { useDeleteVoiceprint } from '../hooks/mutations';
import { useVoiceprint } from '../hooks/queries';
import { errorKey, voiceprintVisible } from '../model/state';
import type { VoiceprintAvailability } from '../model/types';

type Translate = ReturnType<typeof useTranslation>;

function recordedOn(iso: string | null): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString(currentLocale() || undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

function statusLine(state: VoiceprintAvailability, t: Translate): string {
    const vp = state.voiceprint;
    if (state.enrolled) {
        const date = recordedOn(vp?.createdAt ?? null);
        return [
            date ? t('voiceprint.recorded_on', 'Recorded on {date}', { date }) : null,
            vp?.lastMatchedAt ? t('voiceprint.recognised_recently', 'Recently recognised in a meeting') : null,
        ]
            .filter(Boolean)
            .join(' · ');
    }
    if (vp?.status === 'failed') return t(errorKey(vp.errorCode), 'The last attempt failed. Please try again.');
    return t('voiceprint.row_none_desc', 'Takes about half a minute: you read a short text aloud.');
}

export function VoiceprintGroup() {
    const t = useTranslation();
    const theme = useTheme();
    const { toast } = useToast();
    const query = useVoiceprint();
    const remove = useDeleteVoiceprint();
    const [recording, setRecording] = useState(false);
    const [confirming, setConfirming] = useState(false);

    const state = query.data;
    if (!state || !voiceprintVisible(state)) return null;
    const { enrolled, coverage } = state;

    return (
        <>
            <Group
                title={t('voiceprint.title', 'Voice profile')}
                footer={
                    coverage.members > 0
                        ? t('voiceprint.coverage', '{enrolled} of {members} colleagues have a voice profile. The more there are, the better speakers are recognised.', coverage)
                        : t('voiceprint.desc', 'Record your voice once and your name is put on your own turns automatically in meetings recorded by anyone in your organisation. Only you can record your voice profile.')
                }
            >
                <SettingRow
                    label={enrolled ? t('voiceprint.row_active', 'Your voice profile is active') : t('voiceprint.row_none', 'No voice profile yet')}
                    value={statusLine(state, t)}
                    icon={<Icon name="FingerprintPattern" size={16} color={theme.colors.textSecondary} />}
                />
                <SettingRow
                    label={enrolled ? t('voiceprint.rerecord', 'Record again') : t('voiceprint.record', 'Record voice profile')}
                    icon={<Icon name="Mic" size={16} color={theme.colors.textSecondary} />}
                    onPress={() => setRecording(true)}
                />
                {enrolled ? (
                    <SettingRow
                        label={t('voiceprint.delete', 'Delete')}
                        destructive
                        icon={<Icon name="Trash2" size={16} color={theme.colors.error} />}
                        onPress={() => setConfirming(true)}
                    />
                ) : null}
            </Group>

            <EnrolSheet
                visible={recording}
                limits={state.limits}
                onClose={() => setRecording(false)}
                onEnrolled={() => {
                    setRecording(false);
                    toast(t('voiceprint.status_ready', 'Active'), 'success');
                }}
            />
            <ConfirmSheet
                visible={confirming}
                title={t('voiceprint.delete', 'Delete')}
                message={t('voiceprint.delete_confirm', 'Delete your voice profile? Your name will no longer be recognised automatically.')}
                confirmLabel={t('voiceprint.delete_confirm_yes', 'Delete')}
                busy={remove.isPending}
                onCancel={() => setConfirming(false)}
                onConfirm={() => remove.mutate(undefined, { onSettled: () => setConfirming(false) })}
            />
        </>
    );
}
