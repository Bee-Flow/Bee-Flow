/**
 * Everything an Investigate run did, step by step, in a sheet (the web's panel on the right of the chat): each
 * question with its status, time and model, the kinds of source it was allowed, what it searched and read, and
 * its notes (the app's markdown, so the links in them open), then the check. The header names the model that
 * wrote the answer, and every step the tier and model it ran on, in the app's own tier labels.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Markdown } from '@/shared/markdown';
import { researchHeadline, type ResearchActivityKind, type ResearchStep, type ResearchView } from '@/shared/stream';
import { Icon, Sheet, Text, type IconName } from '@/shared/ui';

import { StatusGlyph } from './ResearchParts';
import {
    activityText,
    elapsedText,
    headlineText,
    modelUsedText,
    reviewText,
    runStatsText,
    sheetTitle,
    sourceKindText,
    stepErrorText,
    stepStatusText,
    summaryDoneText,
    writtenWithText,
} from './researchText';

const ACTIVITY_ICON: Record<ResearchActivityKind, IconName> = {
    search: 'Search',
    read: 'Globe',
    internal: 'FolderOpen',
    file: 'FileText',
    other: 'Wrench',
};

const makeStyles = (theme: Theme) => ({
    list: { gap: theme.spacing.lg },
    summary: { gap: 2 },
    section: { gap: theme.spacing.xs, borderTopWidth: 1, borderTopColor: theme.colors.borderDefault, paddingTop: theme.spacing.md },
    meta: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.spacing.xs },
    chip: { borderWidth: 1, borderColor: theme.colors.borderDefault, borderRadius: theme.radii.sm, paddingHorizontal: theme.spacing.sm },
    activity: { gap: 2 },
    activityRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    grow: { flex: 1, minWidth: 0 },
    conflicts: { gap: 2, paddingLeft: theme.spacing.sm },
});

function StepMeta({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const parts = [
        stepStatusText(t, step.status),
        step.durationMs !== null ? elapsedText(t, step.durationMs) : null,
        modelUsedText(t, step.tier, step.modelId),
    ];
    return (
        <View style={styles.meta} testID={`research-step-meta-${step.id}`}>
            <StatusGlyph status={step.status} />
            <Text variant="caption" tone="tertiary" style={styles.grow}>{parts.filter(Boolean).join(' · ')}</Text>
        </View>
    );
}

function StepFindings({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const ended = step.status !== 'pending' && step.status !== 'running';
    if (!step.findings) {
        return ended ? <Text variant="caption" tone="tertiary">{t('chat_research.no_findings', 'Nothing found for this question.')}</Text> : null;
    }
    return (
        <View testID={`research-findings-${step.id}`}>
            <Text variant="label" tone="tertiary" weight="medium">{t('chat_research.findings', 'Findings')}</Text>
            <Markdown value={step.findings} streaming={false} />
        </View>
    );
}

function StepActivity({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    if (!step.activity.length) return null;
    return (
        <View style={styles.activity} testID={`research-activity-${step.id}`}>
            {step.activity.map((a) => (
                <View key={a.callId} style={styles.activityRow} testID={`research-activity-row-${a.kind}`}>
                    <Icon name={ACTIVITY_ICON[a.kind]} size={14} color={a.status === 'error' ? theme.colors.errorInk : theme.colors.textSecondary} />
                    <Text variant="caption" tone="secondary" numberOfLines={1} style={styles.grow}>{activityText(t, a)}</Text>
                </View>
            ))}
        </View>
    );
}

function StepSection({ step, t }: { step: ResearchStep; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const error = stepErrorText(t, step);
    return (
        <View style={styles.section} testID={`research-section-${step.id}`}>
            <Text variant="subheading" accessibilityRole="header">{step.question}</Text>
            {step.round === 2 ? <Text variant="label" tone="tertiary">{t('chat_research.step_follow_up', 'Follow-up')}</Text> : null}
            <StepMeta step={step} t={t} />
            {step.sources.length > 0 ? (
                <View style={styles.chips}>
                    {step.sources.map((kind) => (
                        <View key={kind} style={styles.chip}><Text variant="label" tone="tertiary">{sourceKindText(t, kind)}</Text></View>
                    ))}
                </View>
            ) : null}
            <StepActivity step={step} t={t} />
            <StepFindings step={step} t={t} />
            {error && step.status !== 'stopped' ? <Text variant="caption" tone="tertiary">{error}</Text> : null}
        </View>
    );
}

function RunSummary({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const headline = researchHeadline(view);
    const summary = headline === 'done'
        ? summaryDoneText(t, view.steps.length, elapsedText(t, view.durationMs ?? 0))
        : headlineText(t, headline);
    const writer = writtenWithText(t, view);
    return (
        <View style={styles.summary} testID="research-summary">
            <Text variant="body">{summary}</Text>
            {writer ? <Text variant="caption" tone="tertiary" testID="research-written-with">{writer}</Text> : null}
            <Text variant="caption" tone="tertiary" testID="research-run-stats">{runStatsText(t, view)}</Text>
        </View>
    );
}

function ReviewSection({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    if (!view.review) return null;
    return (
        <View style={styles.section} testID="research-review">
            <Text variant="body">{reviewText(t, view.review.added)}</Text>
            {view.review.conflicts.length > 0 ? (
                <>
                    <Text variant="subheading" accessibilityRole="header">{t('chat_research.conflicts', 'Sources disagree')}</Text>
                    <View style={styles.conflicts}>
                        {view.review.conflicts.map((conflict) => <Text key={conflict} variant="body">{`• ${conflict}`}</Text>)}
                    </View>
                </>
            ) : null}
        </View>
    );
}

/** The steps and the check of a run (a stored one of the earlier version has the steps only). */
export function ResearchActivityList({ view }: { view: ResearchView }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.list} testID="research-activity-list">
            {view.legacy ? null : <RunSummary view={view} t={t} />}
            {view.steps.map((step) => <StepSection key={step.id} step={step} t={t} />)}
            <ReviewSection view={view} t={t} />
        </View>
    );
}

export function ResearchSheet({ view, visible, onClose }: { view: ResearchView; visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    return (
        <Sheet visible={visible} onClose={onClose} title={sheetTitle(t, view)} tall>
            <ResearchActivityList view={view} />
        </Sheet>
    );
}
