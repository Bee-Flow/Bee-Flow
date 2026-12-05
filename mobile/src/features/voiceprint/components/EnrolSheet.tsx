/**
 * Record the voice profile.
 *
 * The passage on screen is the point: the provider wants about 25 seconds of
 * one clear voice, and left to improvise people stop after four. Stop stays
 * off until the minimum is reached, and the recording ends by itself at the
 * maximum. Consent is a separate, unticked box (a voice profile is biometric
 * data), and the microphone cannot start before it is ticked.
 */

import React from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { useTranslation, currentLocale } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Banner, Button, CheckRow, ProgressBar, Sheet, Text } from '@/shared/ui';

import { useEnrolFlow, type EnrolFlow } from '../hooks/useEnrolFlow';
import { passageFor } from '../model/passage';
import { clock, readingProgress } from '../model/state';
import type { VoiceprintLimits } from '../model/types';

function Passage({ recording, secondHalf }: { recording: boolean; secondHalf: boolean }) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.passage}>
            {passageFor(currentLocale()).map((paragraph, i) => (
                <Text
                    key={paragraph}
                    variant="body"
                    style={recording && ((i === 0 && secondHalf) || (i > 0 && !secondHalf)) ? styles.dimmed : undefined}
                >
                    {paragraph}
                </Text>
            ))}
        </View>
    );
}

function hint(flow: EnrolFlow, t: ReturnType<typeof useTranslation>): string {
    if (flow.uploading) return t('voiceprint.state_processing', 'Creating your voice profile…');
    if (flow.recorder.phase !== 'recording') return t('voiceprint.hint_ready', 'Tap the microphone and start reading');
    return flow.canStop ? t('voiceprint.hint_can_stop', 'You can stop now') : t('voiceprint.hint_keep_reading', 'Keep reading…');
}

function Problems({ flow }: { flow: EnrolFlow }) {
    const t = useTranslation();
    const { permission } = flow.recorder;
    const denied = !permission.unknown && !permission.granted && !permission.canAskAgain;
    return (
        <>
            {denied ? (
                <Banner tone="warning" action={<Button label={t('mobile.recording.battery_settings', 'Open app settings')} variant="secondary" size="sm" onPress={() => void Linking.openSettings()} />}>
                    {t('voiceprint.error_mic_denied', 'Microphone access was denied. Allow it in the app settings and try again.')}
                </Banner>
            ) : null}
            {flow.recorder.error ? <Banner tone="error">{flow.recorder.error}</Banner> : null}
            {flow.error ? <Banner tone="error">{flow.error}</Banner> : null}
        </>
    );
}

export function EnrolSheet({
    visible,
    limits,
    onClose,
    onEnrolled,
}: {
    visible: boolean;
    limits: VoiceprintLimits;
    onClose: () => void;
    onEnrolled: () => void;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const flow = useEnrolFlow(limits, onEnrolled);
    const recording = flow.recorder.phase === 'recording';
    const busy = flow.uploading || flow.recorder.phase === 'stopping';

    const close = () => {
        if (busy) return;
        void flow.recorder.cancel();
        flow.reset();
        onClose();
    };

    return (
        <Sheet
            visible={visible}
            onClose={close}
            title={t('voiceprint.modal_title', 'Record your voice profile')}
            subtitle={t('voiceprint.modal_desc', 'Read the text below aloud at your normal pace. The recording stops on its own.')}
        >
            <View style={styles.body}>
                <Passage recording={recording} secondHalf={flow.recorder.elapsed > limits.targetSeconds / 2} />
                <View style={styles.progress}>
                    <ProgressBar
                        fraction={readingProgress(flow.recorder.elapsed, limits.targetSeconds)}
                        label={t('mobile.voiceprint.progress', 'Recording progress')}
                    />
                    <Text variant="caption" tone="secondary">
                        {`${clock(flow.recorder.elapsed)} / ${clock(limits.targetSeconds)} · ${hint(flow, t)}`}
                    </Text>
                </View>
                {!recording && !busy ? (
                    <View style={styles.consent}>
                        <CheckRow
                            checked={flow.consent}
                            onToggle={() => flow.setConsent(!flow.consent)}
                            label={t('voiceprint.consent_label', 'I agree that a voice profile of my voice is created and stored.')}
                        />
                        <Text variant="caption" tone="secondary">
                            {t('voiceprint.consent_detail', 'This is biometric data. It is used only to recognise me in my own organisation’s meeting notes, the recording itself is not kept, and I can delete my voice profile at any time.')}
                        </Text>
                    </View>
                ) : null}
                <Problems flow={flow} />
                <Button
                    label={recording ? t('voiceprint.stop', 'Stop recording') : t('voiceprint.start', 'Start recording')}
                    iconName={recording ? 'Square' : 'Mic'}
                    loading={busy}
                    disabled={(!flow.consent && !recording) || (recording && !flow.canStop)}
                    fullWidth
                    onPress={() => void flow.toggle()}
                />
                <Button
                    label={recording ? t('voiceprint.discard', 'Discard') : t('voiceprint.cancel', 'Cancel')}
                    variant="secondary"
                    disabled={busy}
                    fullWidth
                    onPress={close}
                />
            </View>
        </Sheet>
    );
}

function makeStyles(theme: Theme) {
    return StyleSheet.create({
        passage: { gap: theme.spacing.md, padding: theme.spacing.lg, borderRadius: theme.radii.md, backgroundColor: theme.colors.bgSecondary },
        dimmed: { opacity: 0.45 },
        body: { gap: theme.spacing.lg },
        progress: { gap: theme.spacing.sm },
        consent: { gap: theme.spacing.xs },
    });
}
