/**
 * Meetings — the meeting notes filed into a team project, newest first: when,
 * how long, and how many action items each left. A meeting opens its note.
 * Every member reads them; recording one stays on the Record tab.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { type ViewStyle } from 'react-native';

import { describeError } from '@/core/api/errors';
import { formatDate, useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { BlockList, cardRows, useUserRefresh, type Block } from '@/shared/patterns';
import { Banner, EmptyState, Icon, ListRow, ListSkeleton } from '@/shared/ui';

import type { ProjectMeeting } from '../model/types';

function meetingLine(m: ProjectMeeting, t: TranslateFn): string {
    const minutes = Math.round(m.durationSeconds / 60);
    return [
        formatDate(m.createdAt),
        minutes > 0 ? t('mobile.project_library.minutes', '{count} min', { count: minutes }) : '',
        m.actionItemCount > 0 ? t('project_frame.row.action_items', '{count} action items', { count: m.actionItemCount }) : '',
    ].filter(Boolean).join(' · ');
}

export function MeetingsTab({ meetings, loading, error, refetch }: { meetings: ProjectMeeting[] | null; loading: boolean; error: unknown; refetch: () => Promise<unknown> }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const router = useRouter();
    const refresh = useUserRefresh(() => refetch());
    if (loading) return <ListSkeleton />;
    const list = meetings ?? [];
    const blocks: Block[] = error || meetings === null
        ? [{ key: 'error', gap: 'none', render: () => <Banner tone="error">{error ? describeError(error).message : t('project_content.meetings_error', 'The meetings of this project could not be loaded.')}</Banner> }]
        : list.length === 0
            ? [{ key: 'empty', gap: 'none', render: () => <EmptyState icon="Mic" title={t('project_content.meetings_empty_title', 'No meetings yet')} message={t('project_content.meetings_empty_desc', 'Record or upload a meeting and its transcript, summary and action items land here. Every member can read them; only the person who recorded a meeting can change it.')} /> }]
            : cardRows({
                key: 'meetings',
                rows: list,
                rowKey: (m) => m.id,
                gap: 'none',
                render: (m) => (
                    <ListRow
                        title={m.title || t('project_content.meeting_untitled', 'Untitled meeting')}
                        subtitle={meetingLine(m, t) || undefined}
                        leading={<Icon name="Mic" size={18} />}
                        onPress={() => router.push(`/recordings/${encodeURIComponent(m.id)}`)}
                        chevron
                        testID={`project-meeting-${m.id}`}
                    />
                ),
            });
    return <BlockList blocks={blocks} refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} contentContainerStyle={styles.content} testID="project-meetings" />;
}

const makeStyles = (theme: Theme) => ({
    content: { paddingHorizontal: theme.spacing.lg, paddingTop: theme.spacing.lg, paddingBottom: theme.spacing.xxxl } satisfies ViewStyle,
});
