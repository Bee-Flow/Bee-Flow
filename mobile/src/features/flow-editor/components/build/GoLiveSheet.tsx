/**
 * The question in front of "Go live" and "Make vN live" — the web builder's
 * header/GoLiveDialog: what happens (one sentence from goLive.ts), and, when
 * a NEW version goes live, how ready it is (GET /:id/readiness as the web's
 * checklist rows, and "the last test ran on v3, not on v5"). When the last
 * test failed, never ran, or could not be read, the confirm button waits for
 * "Make it live anyway". Switching a paused automation back on lists nothing
 * and asks for no tick: no new version goes live.
 *
 * Not here (no phone call for it yet): the web's "What changes" field diff of
 * the working copy against the live version (GET …/versions/working/fielddiff/live).
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useReadiness } from '@/features/flow-editor/hooks';
import { Button, CheckRow, Icon, Sheet, Text, type IconName } from '@/shared/ui';

import {
    goLiveSentence, goLiveWords, putsNewVersionLive, readinessItems, testedOnText, untestedReason,
    type GoLiveKind, type ReadinessItem, type ReadinessState,
} from './goLive';
import type { LiveState } from './liveState';

const makeStyles = (theme: Theme) => ({
    body: { gap: theme.spacing.lg } satisfies ViewStyle,
    section: { gap: theme.spacing.sm } satisfies ViewStyle,
    row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } satisfies ViewStyle,
    anyway: { gap: theme.spacing.xs, padding: theme.spacing.sm, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.warning } satisfies ViewStyle,
    reason: { paddingHorizontal: theme.spacing.md } satisfies ViewStyle,
    actions: { gap: theme.spacing.sm } satisfies ViewStyle,
    ok: { color: theme.colors.success },
    todo: { color: theme.colors.warning },
    failed: { color: theme.colors.error },
    optional: { color: theme.colors.textTertiary },
});

// The web's glyphs, except "to do": the phone's icon registry has no CircleDashed, and its alert circle says the same in the warning colour.
const ICON: Record<ReadinessState, IconName> = { ok: 'CircleCheck', todo: 'CircleAlert', failed: 'CircleX', optional: 'Circle' };

export interface GoLiveSheetProps {
    /** Which action waits for its confirmation; null: the sheet is closed. */
    action: GoLiveKind | null;
    live: LiveState | null;
    /** Null before the automation's first save: Go live then saves it first, a first go-live, untested. */
    automationId: string | null;
    onCancel: () => void;
    onConfirm: () => void;
}

function ChecksSection({ items, loading, failed, testedOn }: { items: ReadinessItem[]; loading: boolean; failed: boolean; testedOn: string | null }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.section}>
            <Text variant="subheading">{t('automations.golive.checks_title', 'Before it goes live')}</Text>
            {loading ? <Text variant="caption" tone="tertiary">{t('automations.ready.loading', 'Checking…')}</Text> : null}
            {failed ? <Text variant="caption" tone="error" accessibilityRole="alert">{t('automations.golive.checks_failed', 'The checks could not be loaded.')}</Text> : null}
            {items.map((item) => (
                <View key={item.key} style={styles.row} testID={`golive-check-${item.key}`}>
                    <Icon name={ICON[item.state]} size={16} color={styles[item.state].color} />
                    <Text variant="body">{item.label}</Text>
                </View>
            ))}
            {testedOn ? <Text variant="caption" tone="secondary" testID="golive-tested-on">{testedOn}</Text> : null}
        </View>
    );
}

function AnywayBox({ reason, checked, onToggle }: { reason: string; checked: boolean; onToggle: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.anyway} testID="golive-anyway">
            <CheckRow checked={checked} onToggle={onToggle} label={t('automations.golive.anyway', 'Make it live anyway')} />
            <View style={styles.reason}>
                <Text variant="caption" tone="secondary">{reason}</Text>
            </View>
        </View>
    );
}

/** Everything the sheet shows, from the live state and the readiness answer. */
function useGoLiveModel({ action, live, automationId }: Pick<GoLiveSheetProps, 'action' | 'live' | 'automationId'>) {
    const t = useTranslation();
    // No server row yet: Go live saves it first, so it is a first go-live.
    const state: LiveState = live && automationId ? live : { ...(live ?? EMPTY_LIVE), kind: 'never', liveVersion: null, pendingChanges: 0 };
    const kind = action ?? 'activate';
    const newVersion = action !== null && putsNewVersionLive(state, kind);
    const readiness = useReadiness(newVersion ? automationId : null, String(state.workingVersion ?? ''));
    const loading = newVersion && !!automationId && readiness.isLoading;
    const reason = newVersion && !loading ? untestedReason(readiness.data, readiness.isError, t, { saved: !!automationId, version: state.workingVersion }) : null;
    return {
        sentence: goLiveSentence(state, kind, t),
        words: goLiveWords(state, newVersion, t),
        showChecks: newVersion && !!automationId,
        items: readiness.data ? readinessItems(readiness.data, t, state.workingVersion) : [],
        testedOn: testedOnText(readiness.data, state.workingVersion, t),
        loading,
        failed: readiness.isError,
        reason,
    };
}

const EMPTY_LIVE: LiveState = {
    kind: 'never', liveVersion: null, workingVersion: null, pendingChanges: 0, primary: 'activate', canPause: false, managed: false, notDeployed: false,
};

export function GoLiveSheet({ action, live, automationId, onCancel, onConfirm }: GoLiveSheetProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [anyway, setAnyway] = useState(false);
    const m = useGoLiveModel({ action, live, automationId });
    const close = () => {
        setAnyway(false);
        onCancel();
    };
    const confirm = () => {
        setAnyway(false);
        onConfirm();
    };
    return (
        <Sheet visible={action !== null} onClose={close} title={m.words.title}>
            <View style={styles.body}>
                <Text variant="body" testID="golive-what">{m.sentence}</Text>
                {m.showChecks ? <ChecksSection items={m.items} loading={m.loading} failed={m.failed} testedOn={m.testedOn} /> : null}
                {m.reason ? <AnywayBox reason={m.reason} checked={anyway} onToggle={() => setAnyway((v) => !v)} /> : null}
                <View style={styles.actions}>
                    <Button
                        label={m.words.confirm}
                        onPress={confirm}
                        disabled={m.loading || (!!m.reason && !anyway)}
                        variant="primary"
                        size="lg"
                        fullWidth
                        testID="golive-confirm"
                    />
                    <Button label={t('common.cancel', 'Cancel')} onPress={close} variant="ghost" size="lg" fullWidth testID="golive-cancel" />
                </View>
            </View>
        </Sheet>
    );
}
