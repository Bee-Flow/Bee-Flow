/**
 * The two headline cards of the Quality tab (the web's QualityHero): the
 * approval of the answers people rated, and the tasks that ended early by
 * type — each with its share of all AI calls when the page knows them.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { compactNumber } from '@/features/usage';
import { Group, Text } from '@/shared/ui';

import { SegmentBar } from './SegmentBar';
import { approvalPct, coveragePct, TERMINATION_TYPES, typeCounts } from '../model/quality';
import { terminationTypeName } from '../model/report';
import type { FeedbackSummary, TerminationSummary, TerminationType } from '../model/types';

export function ApprovalCard({ summary, totalCalls }: { summary: FeedbackSummary; totalCalls: number | null }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const pct = approvalPct(summary.up, summary.down);
    const coverage = coveragePct(summary.up + summary.down, totalCalls);
    const label = t('org.quality_approval_label', 'Approval · answers people rated');
    return (
        <Group>
            <View style={styles.card} testID="approval-card">
                <Text variant="label" tone="tertiary">{label.toUpperCase()}</Text>
                <View style={styles.value}>
                    <Text variant="title">{pct === null ? '—' : `${pct}%`}</Text>
                    <Text variant="caption" tone="tertiary" style={styles.meta}>
                        {pct === null
                            ? t('org.quality_approval_none', 'No ratings in this period')
                            : t('org.quality_approval_meta', '{total} ratings · {up} up, {down} down · {comments} with a comment', {
                                  total: compactNumber(summary.up + summary.down),
                                  up: compactNumber(summary.up),
                                  down: compactNumber(summary.down),
                                  comments: compactNumber(summary.withComments),
                              })}
                    </Text>
                </View>
                <SegmentBar
                    height={10}
                    segments={[
                        { value: summary.up, color: theme.colors.textPrimary, label: t('org.feedback_positive', 'Positive') },
                        { value: summary.down, color: theme.colors.warning, label: t('org.feedback_negative', 'Negative') },
                    ]}
                />
                {coverage !== null && totalCalls !== null ? (
                    <Text variant="caption" tone="secondary">
                        {t('org.quality_approval_coverage', 'Ratings cover {pct}% of the {calls} calls.', { pct: coverage, calls: compactNumber(totalCalls) })}
                    </Text>
                ) : null}
            </View>
        </Group>
    );
}

export function TerminationsCard({
    summary,
    largeInput,
    totalCalls,
}: {
    summary: TerminationSummary | null;
    largeInput: number;
    totalCalls: number | null;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const counts = typeCounts(summary?.byType);
    const total = summary?.total ?? 0;
    const colors: Record<TerminationType, string> = {
        max_tokens: theme.colors.textPrimary,
        max_iterations: theme.colors.textMuted,
        error: theme.colors.warning,
        aborted: theme.colors.borderDefault,
    };
    const labelOf = (type: TerminationType) => terminationTypeName(type, t);
    const share = coveragePct(total, totalCalls);
    const parts = [
        share !== null ? t('org.quality_term_share', '{pct}% of calls', { pct: share }) : null,
        t('org.quality_term_large', '{n} likely caused by a large input', { n: compactNumber(largeInput) }),
    ].filter(Boolean);
    const label = t('org.quality_term_label', 'Terminations · tasks that ended early');
    return (
        <Group>
            <View style={styles.card} testID="terminations-card">
                <Text variant="label" tone="tertiary">{label.toUpperCase()}</Text>
                <View style={styles.value}>
                    <Text variant="title">{compactNumber(total)}</Text>
                    <Text variant="caption" tone="tertiary" style={styles.meta}>{parts.join(' · ')}</Text>
                </View>
                <SegmentBar height={10} segments={TERMINATION_TYPES.map((type) => ({ value: counts[type], color: colors[type], label: labelOf(type) }))} />
                <Text variant="caption" tone="secondary">
                    {TERMINATION_TYPES.map((type) => `${labelOf(type)} ${counts[type]}`).join(' · ')}
                </Text>
            </View>
        </Group>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        card: { gap: theme.spacing.sm, padding: theme.spacing.lg },
        value: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: theme.spacing.sm },
        meta: { flexShrink: 1 },
    });
