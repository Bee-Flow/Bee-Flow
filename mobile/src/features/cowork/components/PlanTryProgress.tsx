/**
 * One test of a task's steps, step by step: reads run on real data, anything that would change or send is held
 * back and shown as what it would have done. Once it is over, one line says how it went. The web's
 * task/CoworkTestProgress.tsx and CoworkEffectPreview.tsx.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Icon, ListRow, Spinner, Text, type IconName } from '@/shared/ui';

import type { PlanState, PlanTryState, PlanTryStep } from '../model/planTypes';
import { testEndedLine } from '../model/planWords';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.xs },
        line: { flexDirection: 'row', gap: theme.spacing.sm, alignItems: 'flex-start' },
        preview: { paddingHorizontal: theme.spacing.md, paddingBottom: theme.spacing.sm },
    });

function stepLook(step: PlanTryStep, t: TranslateFn): { icon: IconName; word: string } {
    if (step.held) return { icon: 'Pause', word: t('mobile.cowork.try.held', 'Held back: nothing was changed or sent') };
    if (step.status === 'failed' || step.status === 'error') return { icon: 'CircleAlert', word: step.error ?? t('run_status.error', 'Failed') };
    if (step.status === 'not_reached') return { icon: 'Clock', word: t('mobile.cowork.try.not_reached', 'Not reached') };
    if (step.status === 'pending' || step.status === 'running') return { icon: 'Clock', word: t('approvals.status_pending', 'Waiting') };
    return { icon: 'Check', word: t('cowork_home.status.done', 'Done') };
}

function TryStepRow({ step }: { step: PlanTryStep }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const look = stepLook(step, t);
    const failed = look.icon === 'CircleAlert';
    return (
        <View>
            <ListRow
                title={step.title}
                subtitle={look.word}
                wrapTitle
                chevron={false}
                leading={<Icon name={look.icon} size={16} color={failed ? theme.colors.error : theme.colors.textMuted} />}
            />
            {step.held && step.preview ? (
                <View style={styles.preview}>
                    <Text variant="caption" tone="secondary" selectable>
                        {step.preview}
                    </Text>
                </View>
            ) : null}
        </View>
    );
}

export function PlanTryProgress({ plan, state }: { plan: PlanState | undefined; state: PlanTryState | undefined }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const ended = state?.done ? testEndedLine(plan, state, t) : null;
    return (
        <View style={styles.root} testID="cowork-plan-try">
            <View style={styles.line}>
                {ended ? (
                    <Icon name={ended.ok ? 'Check' : 'CircleAlert'} size={16} color={ended.ok ? theme.colors.success : theme.colors.warningInk} />
                ) : (
                    <Spinner size="small" />
                )}
                <Text variant="body" tone={ended && !ended.ok ? 'warning' : 'primary'}>
                    {ended?.line ?? t('cowork_task.moment.testing', 'I’m testing the steps once. Nothing is changed or sent.')}
                </Text>
            </View>
            {(state?.steps ?? []).map((step) => (
                <TryStepRow key={step.id} step={step} />
            ))}
        </View>
    );
}
