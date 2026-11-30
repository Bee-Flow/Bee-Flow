/**
 * "From Meetings": pick one of your meetings and its notes join this chat as
 * a file (title, summary, action items, transcript). From there it is a source
 * like any other: listed in the source bar, read once, kept for the chat.
 */
import { useState } from 'react';
import { fetchMeetingAsFile } from '@/api/queries/chatMeetingFile';
import MeetingPicker from '@/components/meeting-picker/MeetingPicker';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';

export interface AddMeetingDialogProps {
    open: boolean;
    onClose: () => void;
    /** The meeting's notes as a file, for the composer's own intake. */
    onFile: (file: File) => void;
}

export default function AddMeetingDialog({ open, onClose, onFile }: AddMeetingDialogProps) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const close = () => { setFailed(false); onClose(); };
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
            close();
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open={open}
            onClose={close}
            title={t('chat_state.add_meeting_title', 'Add a meeting to this chat')}
            description={t('chat_state.add_meeting_description', 'Bee reads the notes and the transcript of the meeting you choose.')}
        >
            {open && (
                <MeetingPicker
                    mode="single"
                    onSelect={(m) => { void pick(m); }}
                    placeholder={t('chat_state.add_meeting_search', 'Search your meetings…')}
                />
            )}
            {failed && (
                <p role="alert" className="mt-2 text-[var(--ui-danger)]">
                    {t('chat_state.add_meeting_failed', "This meeting couldn't be added. Try again, or open it in Meetings.")}
                </p>
            )}
        </Dialog>
    );
}
