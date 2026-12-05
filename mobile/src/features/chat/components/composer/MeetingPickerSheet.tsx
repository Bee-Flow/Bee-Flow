/**
 * "From Meetings": pick one of your meetings and its notes join this message
 * as a file (title, summary, action items, transcript), a source like any
 * other (the web's AddMeetingPicker). Read through the note's own route, so
 * only a note the person may open can be added.
 */

import React, { useMemo, useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { meetingAsAttachment } from '@/features/chat/model/meetingAttachment';
import type { Attachment } from '@/features/chat/model/types';
import { useTranscriptions } from '@/features/recording';
import { Banner, EmptyState, ErrorState, ListRow, ListSkeleton, SearchField, Sheet } from '@/shared/ui';

/** Meetings listed at once; the search narrows the rest. */
const SHOWN = 50;

export function MeetingPickerSheet({
    visible,
    onClose,
    onFile,
}: {
    visible: boolean;
    onClose: () => void;
    onFile: (file: Attachment) => void;
}) {
    const t = useTranslation();
    const list = useTranscriptions();
    const [search, setSearch] = useState('');
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const rows = useMemo(() => {
        const term = search.trim().toLowerCase();
        return (list.data ?? [])
            .filter((m) => m.status === 'completed' && (!term || m.title.toLowerCase().includes(term)))
            .slice(0, SHOWN);
    }, [list.data, search]);

    const pick = async (id: string) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        try {
            onFile(
                await meetingAsAttachment(id, {
                    summary: t('chat_state.meeting_file_summary', 'Summary'),
                    actions: t('chat_state.meeting_file_actions', 'Action items'),
                    transcript: t('chat_state.meeting_file_transcript', 'Transcript'),
                    untitled: t('chat_state.meeting_file_untitled', 'Meeting'),
                }),
            );
            onClose();
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('chat_state.add_meeting_title', 'Add a meeting to this chat')}
            subtitle={t('chat_state.add_meeting_description', 'Bee reads the notes and the transcript of the meeting you choose.')}
            tall
        >
            <SearchField value={search} onChangeText={setSearch} placeholder={t('chat_state.add_meeting_search', 'Search your meetings…')} />
            {failed ? (
                <Banner tone="error">
                    {t('chat_state.add_meeting_failed', "This meeting couldn't be added. Try again, or open it in Meetings.")}
                </Banner>
            ) : null}
            {list.isLoading ? (
                <ListSkeleton rows={4} />
            ) : list.isError ? (
                <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            ) : rows.length === 0 ? (
                <EmptyState title={t('mobile.chat.meetings_none', 'No meetings to add yet.')} />
            ) : (
                rows.map((meeting) => (
                    <ListRow
                        key={meeting.id}
                        title={meeting.title || t('chat_state.meeting_file_untitled', 'Meeting')}
                        subtitle={meeting.summarySnippet || undefined}
                        onPress={() => void pick(meeting.id)}
                    />
                ))
            )}
        </Sheet>
    );
}
