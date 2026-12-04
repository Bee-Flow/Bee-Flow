/**
 * What people thought of the answers (OrgFeedbackPanel): a filter, the review
 * alert and every item in a virtualised list. The person is a pseudonym unless
 * an audited reveal named them. The conversation snapshot is not rendered on
 * the phone; a row says one exists. The Quality tab's cards, views and reveal
 * banner come in as `header`.
 */

import React, { useState, type ReactElement } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItem } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { shortModel } from '@/features/usage';
import { absoluteDate } from '@/shared/lib/display';
import { Banner, EmptyState, FilterPills, ListRow } from '@/shared/ui';

import type { FeedbackReport } from '../api/endpoints';
import { feedbackNeedsReview, filterFeedback, positiveRate, type FeedbackFilter } from '../model/report';
import type { FeedbackItem } from '../model/types';

function FeedbackRow({ item }: { item: FeedbackItem }) {
    const t = useTranslation();
    const who = item.person?.name ?? t('org.feedback_anonymous', 'Anonymous');
    const about = [item.agentName, item.model ? shortModel(item.model) : null, item.source].filter(Boolean).join(' · ');
    const shared = item.hasConversation ? t('org.feedback_chip_with_convo', 'Shared conversation') : null;
    return (
        <ListRow
            title={`${item.rating === 'up' ? '👍' : '👎'} ${item.comment ?? who}`}
            subtitle={[item.comment ? who : null, about, shared].filter(Boolean).join(' · ') || undefined}
            meta={absoluteDate(item.createdAt)}
            wrapTitle
        />
    );
}

const renderItem: ListRenderItem<FeedbackItem> = ({ item }) => <FeedbackRow item={item} />;
const keyOf = (item: FeedbackItem) => item.id;

export function FeedbackPane({
    report,
    header,
    refresh,
}: {
    report: FeedbackReport;
    header: ReactElement;
    refresh: { refreshing: boolean; onRefresh: () => void };
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [filter, setFilter] = useState<FeedbackFilter>('all');
    const { summary, items } = report;
    const rate = positiveRate(summary);
    const listHeader = (
        <View>
            {header}
            <View style={styles.header}>
                {feedbackNeedsReview(summary) ? (
                    <Banner tone="warning">
                        {t('mobile.orgUsage.feedback_review', 'Positive rate {pct}% on {n} items — review the negative comments.', { pct: Math.round((rate ?? 0) * 100), n: summary.total })}
                    </Banner>
                ) : null}
                <FilterPills
                    value={filter}
                    onChange={setFilter}
                    scroll
                    testID="feedback-filter"
                    accessibilityLabel={t('org.feedback_filters', 'Feedback filters')}
                    options={[
                        { value: 'all', label: t('org.feedback_chip_all', 'All') },
                        { value: 'positive', label: t('org.feedback_chip_positive', 'Positive') },
                        { value: 'negative', label: t('org.feedback_chip_negative', 'Negative') },
                        { value: 'comments', label: t('org.feedback_chip_comments', 'With comment') },
                        { value: 'with_convo', label: t('org.feedback_chip_with_convo', 'Shared conversation') },
                    ]}
                />
            </View>
        </View>
    );
    return (
        <FlatList
            data={filterFeedback(items, filter)}
            keyExtractor={keyOf}
            renderItem={renderItem}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={<EmptyState icon="ThumbsUp" title={t('org.feedback_empty', 'No feedback entries')} />}
            refreshing={refresh.refreshing}
            onRefresh={refresh.onRefresh}
        />
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        header: { gap: theme.spacing.md, paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.md },
    });
