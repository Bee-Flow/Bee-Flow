/**
 * The pieces the Investigate card is drawn from: the status glyphs, the phase stepper, the step list, the counters
 * and the notes under a finished run. Neutral throughout, no fills: a failed glyph is the only thing in the error
 * colour, and the running ones are the app's own spinner.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import type { ResearchPhase, ResearchStep, ResearchView } from '@/shared/stream';
import { Icon, Spinner, Text } from '@/shared/ui';

import { activityText, citationText, countersText, limitTexts, phaseText, reviewText, stepStatusText } from './researchText';

type GlyphStatus = ResearchPhase['status'] | ResearchStep['status'];

export const makeStyles = (theme: Theme) => ({
    glyph: { width: 16, height: 16, alignItems: 'center' as const, justifyContent: 'center' as const },
    phases: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: theme.spacing.md, rowGap: theme.spacing.xs },
    phase: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    steps: { gap: theme.spacing.sm },
    step: { flexDirection: 'row' as const, gap: theme.spacing.sm },
    stepText: { flex: 1, minWidth: 0, gap: 2 },
    questionRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    tag: { borderWidth: 1, borderColor: theme.colors.borderDefault, borderRadius: theme.radii.sm, paddingHorizontal: theme.spacing.xs },
    notes: { gap: theme.spacing.xs },
    note: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    conflicts: { gap: 2, paddingLeft: theme.spacing.sm },
    shrink: { flexShrink: 1 },
});

/** A check, the spinner, a circle, a dash or (in the error colour, the only colour) an alert. */
export function StatusGlyph({ status }: { status: GlyphStatus }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const muted = theme.colors.textSecondary;
    return (
        <View style={styles.glyph} testID={`research-glyph-${status}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {status === 'active' || status === 'running' ? <Spinner /> : null}
            {status === 'done' ? <Icon name="Check" size={14} color={muted} /> : null}
            {status === 'pending' ? <Icon name="Circle" size={12} color={muted} /> : null}
            {status === 'skipped' || status === 'stopped' ? <Icon name="Minus" size={14} color={muted} /> : null}
            {status === 'failed' ? <Icon name="CircleAlert" size={14} color={theme.colors.errorInk} /> : null}
        </View>
    );
}

/** The four phases inline, each with its glyph. */
export function PhaseStepper({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.phases} testID="research-phases" accessibilityRole="list">
            {view.phases.map((phase) => (
                <View key={phase.id} style={styles.phase} testID={`research-phase-${phase.id}`}>
                    <StatusGlyph status={phase.status} />
                    <Text variant="caption" tone={phase.status === 'active' ? 'primary' : 'secondary'}>{phaseText(t, phase.id)}</Text>
                </View>
            ))}
        </View>
    );
}

function StepRow({ step, t, live }: { step: ResearchStep; t: TranslateFn; live: boolean }) {
    const styles = useThemedStyles(makeStyles);
    const latest = live && step.status === 'running' ? step.activity[step.activity.length - 1] : undefined;
    return (
        <View style={styles.step} testID={`research-step-${step.id}`} accessibilityLabel={`${step.question}, ${stepStatusText(t, step.status)}`}>
            <StatusGlyph status={step.status} />
            <View style={styles.stepText}>
                <View style={styles.questionRow}>
                    <Text variant="body" numberOfLines={2}>{step.question}</Text>
                    {step.round === 2 ? (
                        <View style={styles.tag}>
                            <Text variant="label" tone="tertiary">{t('chat_research.step_follow_up', 'Follow-up')}</Text>
                        </View>
                    ) : null}
                </View>
                {latest ? <Text variant="caption" tone="tertiary" numberOfLines={1}>{activityText(t, latest)}</Text> : null}
            </View>
        </View>
    );
}

/** The plan's questions with their status; while running, the newest thing each running step did. */
export function StepList({ steps, live = false }: { steps: readonly ResearchStep[]; live?: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    if (!steps.length) return null;
    return (
        <View style={styles.steps} testID="research-steps">
            {steps.map((step) => <StepRow key={step.id} step={step} t={t} live={live} />)}
        </View>
    );
}

export function Counters({ view }: { view: ResearchView }) {
    const t = useTranslation();
    return <Text variant="caption" tone="tertiary" testID="research-counters">{countersText(t, view.sources.found, view.sources.read)}</Text>;
}

/** Under a finished run's plan: the check, conflicts between sources, limits hit and the answer's links. */
export function RunNotes({ view }: { view: ResearchView }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const citation = citationText(t, view);
    const conflicts = view.review?.conflicts ?? [];
    return (
        <View style={styles.notes} testID="research-notes">
            {view.review ? <Text variant="caption" tone="tertiary">{reviewText(t, view.review.added)}</Text> : null}
            {conflicts.length > 0 ? (
                <View>
                    <Text variant="caption" tone="tertiary" weight="medium">{t('chat_research.conflicts', 'Sources disagree')}</Text>
                    <View style={styles.conflicts}>
                        {conflicts.map((conflict) => <Text key={conflict} variant="caption" tone="tertiary">{`• ${conflict}`}</Text>)}
                    </View>
                </View>
            ) : null}
            {limitTexts(t, view).map((text) => <Text key={text} variant="caption" tone="tertiary">{text}</Text>)}
            {citation ? (
                <View style={styles.note} testID="research-citations">
                    {citation.unmatched ? <Icon name="TriangleAlert" size={14} color={theme.colors.textSecondary} /> : null}
                    <Text variant="caption" tone="tertiary" style={styles.shrink}>{citation.text}</Text>
                </View>
            ) : null}
        </View>
    );
}
