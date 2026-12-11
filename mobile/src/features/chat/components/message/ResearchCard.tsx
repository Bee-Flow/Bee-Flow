/**
 * An Investigate run above its answer (the web's ResearchCard): the plan, what is being looked up now, how many
 * sources were found and read, and how long it took. While it runs it shows the phases and the steps; once done it
 * folds to one line that opens the plan and the notes. "Show activity" opens every step's searches, reads and notes
 * in a sheet. The same card draws the live bubble (the turn's `research`) and a stored message (its `swarm`, read
 * as `research`). Neutral: a border and text, no fills.
 */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useResearchElapsed } from '@/features/chat/hooks/useResearchElapsed';
import { researchHeadline, researchProgress, type ResearchHeadline, type ResearchView } from '@/shared/stream';
import { Icon, Text } from '@/shared/ui';

import { Counters, PhaseStepper, RunNotes, StatusGlyph, StepList } from './ResearchParts';
import { ResearchActivityList, ResearchSheet } from './ResearchSheet';
import { elapsedText, headlineText, stepsProgressText, summaryDoneText } from './researchText';

const makeStyles = (theme: Theme) => ({
    card: {
        marginVertical: theme.spacing.sm, gap: theme.spacing.sm, padding: theme.spacing.md,
        borderWidth: 1, borderColor: theme.colors.borderDefault, borderRadius: theme.radii.md,
    },
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm },
    wrap: { flexWrap: 'wrap' as const },
    grow: { flex: 1, minWidth: 0 },
    spread: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: theme.spacing.sm },
    action: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs, minHeight: 32 },
});

/** The sheet's opener, shared by every card state that has a run to open. */
function useSheet(view: ResearchView) {
    const [open, setOpen] = useState(false);
    const element = <ResearchSheet view={view} visible={open} onClose={() => setOpen(false)} />;
    return { show: () => setOpen(true), element };
}

function TextAction({ label, icon, onPress, expanded, testID }: {
    label: string; icon: 'ListChecks' | 'ChevronDown' | 'ChevronRight'; onPress: () => void; expanded?: boolean; testID: string;
}) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={expanded === undefined ? undefined : { expanded }} style={styles.action} testID={testID}>
            <Icon name={icon} size={14} color={theme.colors.textSecondary} />
            <Text variant="caption" tone="secondary" weight="medium">{label}</Text>
        </Pressable>
    );
}

/** The search glyph, the tier's name, the run's title, and on the right the time it took (or is taking). */
function CardHeader({ view, elapsedMs, t }: { view: ResearchView; elapsedMs: number; t: TranslateFn }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.row}>
            <Icon name="Search" size={16} color={theme.colors.textSecondary} />
            <Text variant="body" numberOfLines={1} style={styles.grow}>
                <Text variant="body" weight="medium">{t('chat_research.name', 'Investigate')}</Text>
                {view.title ? <Text variant="body" tone="tertiary">{` · ${view.title}`}</Text> : null}
            </Text>
            <Text variant="caption" tone="tertiary" testID="research-elapsed">{elapsedText(t, elapsedMs)}</Text>
        </View>
    );
}

function ShowActivity({ show, t }: { show: () => void; t: TranslateFn }) {
    return <TextAction label={t('chat_research.show_activity', 'Show activity')} icon="ListChecks" onPress={show} testID="research-show-activity" />;
}

function RunningCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const elapsedMs = useResearchElapsed(view);
    const sheet = useSheet(view);
    const progress = researchProgress(view, 0);
    return (
        <View style={styles.card} testID="research-card" accessibilityLabel={t('chat_research.name', 'Investigate')}>
            <CardHeader view={view} elapsedMs={elapsedMs} t={t} />
            <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite" testID="research-headline">{headlineText(t, headline)}</Text>
            <PhaseStepper view={view} t={t} />
            {view.mode === 'research' && headline !== 'writing' ? <StepList steps={view.steps} live /> : null}
            {headline === 'writing' && progress.stepsTotal > 0 ? (
                <Text variant="caption" tone="tertiary">{stepsProgressText(t, progress.stepsDone, progress.stepsTotal)}</Text>
            ) : null}
            <View style={styles.spread}>
                <Counters view={view} />
                {view.runId ? <ShowActivity show={sheet.show} t={t} /> : null}
            </View>
            {sheet.element}
        </View>
    );
}

function DoneCard({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    const sheet = useSheet(view);
    return (
        <View style={styles.card} testID="research-card" accessibilityLabel={t('chat_research.name', 'Investigate')}>
            <View style={styles.row}>
                <StatusGlyph status="done" />
                <Text variant="body" numberOfLines={2} style={styles.grow} testID="research-headline">
                    {summaryDoneText(t, view.steps.length, elapsedText(t, view.durationMs ?? 0))}
                </Text>
            </View>
            <View style={styles.spread}>
                <Counters view={view} />
                <TextAction
                    label={open ? t('chat_research.hide_plan', 'Hide plan') : t('chat_research.show_plan', 'Show plan')}
                    icon={open ? 'ChevronDown' : 'ChevronRight'} expanded={open} onPress={() => setOpen((v) => !v)} testID="research-toggle"
                />
                {view.runId ? <ShowActivity show={sheet.show} t={t} /> : null}
            </View>
            {open ? (
                <>
                    <StepList steps={view.steps} />
                    <RunNotes view={view} />
                </>
            ) : null}
            {sheet.element}
        </View>
    );
}

function EndedCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const sheet = useSheet(view);
    return (
        <View style={styles.card} testID="research-card" accessibilityLabel={t('chat_research.name', 'Investigate')}>
            <CardHeader view={view} elapsedMs={view.durationMs ?? 0} t={t} />
            <View style={styles.row}>
                <StatusGlyph status={view.state === 'failed' ? 'failed' : 'stopped'} />
                <Text variant="body" style={styles.grow} testID="research-headline">{headlineText(t, headline)}</Text>
            </View>
            <StepList steps={view.steps} />
            {view.runId && view.steps.length > 0 ? <View style={styles.row}><ShowActivity show={sheet.show} t={t} /></View> : null}
            {sheet.element}
        </View>
    );
}

/** Answered without research, a few questions first, or nothing to look in: one line. */
function OneLineCard({ view, headline, t }: { view: ResearchView; headline: ResearchHeadline; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={[styles.card, styles.row]} testID="research-card" accessibilityLabel={t('chat_research.name', 'Investigate')}>
            <StatusGlyph status={view.state === 'running' ? 'running' : 'done'} />
            <Text variant="body" weight="medium">{t('chat_research.name', 'Investigate')}</Text>
            <Text variant="caption" tone="secondary" style={styles.grow} testID="research-headline">{headlineText(t, headline)}</Text>
        </View>
    );
}

/** A run of the earlier version: its researchers' notes, behind a toggle. */
function LegacyCard({ view, t }: { view: ResearchView; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    return (
        <View style={styles.card} testID="research-card" accessibilityLabel={t('chat_research.legacy_name', 'Research (earlier version)')}>
            <TextAction
                label={t('chat_research.legacy_name', 'Research (earlier version)')}
                icon={open ? 'ChevronDown' : 'ChevronRight'} expanded={open} onPress={() => setOpen((v) => !v)} testID="research-toggle"
            />
            {open ? <ResearchActivityList view={view} /> : null}
        </View>
    );
}

const ONE_LINE: ReadonlySet<ResearchHeadline> = new Set(['answer', 'clarify', 'no_sources']);

export function ResearchCard({ view }: { view: ResearchView }) {
    const t = useTranslation();
    if (view.legacy) return <LegacyCard view={view} t={t} />;
    const headline = researchHeadline(view);
    if (ONE_LINE.has(headline)) return <OneLineCard view={view} headline={headline} t={t} />;
    if (headline === 'done') return <DoneCard view={view} t={t} />;
    if (headline === 'failed' || headline === 'stopped') return <EndedCard view={view} headline={headline} t={t} />;
    return <RunningCard view={view} headline={headline} t={t} />;
}
