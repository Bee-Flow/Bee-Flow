/**
 * "From Meetings": pick one of your meetings and its notes join this chat as
 * a file (title, summary, action items, transcript). From there it is a source
 * like any other: listed in the source bar, read once, kept for the chat.
 *
 * It opens beside the composer's "+" menu, a step to the right of "Add from Bee Flow", with the search on top.
 * Like every picker in that flyout it is a `<div class="relative">` around its absolutely placed panel; the menu
 * closes it on an outside click, and choosing a meeting closes the menu.
 */
import { useState } from 'react';
import { fetchMeetingAsFile } from '@/api/queries/chatMeetingFile';
import MeetingPicker from '@/components/meeting-picker/MeetingPicker';
import useTranslation from '@/hooks/useTranslation';
import { useComposerMenu } from '../composerMenuContext';

export interface AddMeetingPickerProps {
    open: boolean;
    onClose: () => void;
    /** The meeting's notes as a file, for the composer's own intake. */
    onFile: (file: File) => void;
}

export default function AddMeetingPicker({ open, onClose, onFile }: AddMeetingPickerProps) {
    const { t } = useTranslation();
    const menu = useComposerMenu();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    if (!open) return null;
    const pick = async (meeting: { id: string }) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        try {
            const file = await fetchMeetingAsFile(meeting.id, {
                summary: t('chat_state.meeting_file_summary', 'Summary'),
                actions: t('chat_state.meeting_file_actions', 'Action items'),
                transcript: t('chat_state.meeting_file_transcript', 'Transcript'),
                untitled: t('chat_state.meeting_file_untitled', 'Meeting'),
            });
            onFile(file);
            onClose();
            menu?.close();
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="relative">
            <div
                role="dialog"
                aria-label={t('chat_state.add_meeting_title', 'Add a meeting to this chat')}
                data-testid="add-meeting-picker"
                data-solid-popover
                className="absolute bottom-full left-0 mb-2 w-[320px] max-w-[calc(100vw-32px)] max-h-[420px] flex flex-col overflow-hidden rounded-xl border shadow-xl bg-[var(--bg-primary)] border-[var(--border-default)]"
            >
                <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                    <div className="text-xs font-medium text-[var(--text-primary)]">{t('chat_state.add_meeting_title', 'Add a meeting to this chat')}</div>
                    <div className="text-[11px] text-[var(--text-tertiary)]">{t('chat_state.add_meeting_description', 'Bee reads the notes and the transcript of the meeting you choose.')}</div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    <MeetingPicker
                        mode="single"
                        onSelect={(m) => { void pick(m); }}
                        placeholder={t('chat_state.add_meeting_search', 'Search your meetings…')}
                    />
                    {failed && (
                        <p role="alert" className="mt-2 text-xs text-[var(--ui-danger)]">
                            {t('chat_state.add_meeting_failed', "This meeting couldn't be added. Try again, or open it in Meetings.")}
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
}
