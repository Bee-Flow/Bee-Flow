import { useState } from 'react';
import ItemHomeControl, { type HomeChange, type HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import MeetingAudienceDialog, { type MeetingAudienceChange } from './MeetingAudienceDialog';
import { meetingHome, meetingSharePeople, sharedWithReader } from './meetingHome';
import type { MeetingNote, MeetingRowPatch } from './meetingDetailTypes';

/**
 * The meeting's home chip with the one Share dialog behind it (redesign 5.7.1):
 * where the meeting lives, who can open it, and its move to or out of a
 * project. The owner adds and removes colleagues here; a reader sees who owns
 * it. The page holds which dialog is open, so "Move to project…" in the
 * meeting's menu opens the same question. What changes is written back into
 * the open note and the library row. Outside a project the owner also reaches
 * the organisation / groups choice from the dialog: one place to share a meeting.
 */
export default function MeetingHomeControl({ meeting, projectName, viewer, overlay, onOverlayChange, setLocal, onRowChanged, refresh }: {
    meeting: MeetingNote;
    /** The name of the project the meeting lives in; a plain "Project" while it loads. */
    projectName: string;
    viewer: { id: string | null | undefined; name: string };
    overlay: HomeOverlay;
    onOverlayChange: (overlay: HomeOverlay) => void;
    setLocal: (update: (note: MeetingNote) => MeetingNote) => void;
    onRowChanged?: (id: string, patch: MeetingRowPatch) => void;
    refresh: () => unknown;
}) {
    const { t } = useTranslation();
    const [audienceOpen, setAudienceOpen] = useState(false);
    const isOwner = meeting.isOwner !== false;
    const projectId = typeof meeting.projectId === 'string' && meeting.projectId ? meeting.projectId : null;
    const home = meetingHome(meeting, projectName);
    // Shared with a reader by name: who shared it, as the chip says, and no count of the others they cannot see.
    const reader = home.kind === 'people' && sharedWithReader(meeting) && !meeting.sharedGroups?.length;
    const sharedBy = meeting.sharedBy?.name;
    const readerWords = !reader ? {} : sharedBy ? {
        homeLabel: t('meeting_notes.shared_with_you_by', 'Shared with you by {name}', { name: sharedBy }),
        shareSentence: t('meeting_notes.shared_with_you_sentence', 'You can open this because {name} shared it with you.', { name: sharedBy }),
    } : {
        homeLabel: t('meeting_notes.shared_with_you', 'Shared with you'),
        shareSentence: t('meeting_notes.shared_with_you_sentence_plain', 'You can open this because it was shared with you.'),
    };
    const onChanged = ({ meetingPeople, projectId: movedTo }: HomeChange) => {
        if (meetingPeople) setLocal((p) => ({ ...p, sharedWith: meetingPeople.map((x) => x.id), sharedWithPeople: meetingPeople }));
        if (movedTo === undefined) return;
        setLocal((p) => ({ ...p, projectId: movedTo }));
        onRowChanged?.(meeting.id, { projectId: movedTo });
        void refresh();
    };
    const onAudience = ({ isPublished, sharedGroups, sharedWith, sharedWithPeople }: MeetingAudienceChange) => {
        const people = sharedWith ? { sharedWith, sharedWithPeople } : {};
        setLocal((p) => ({ ...p, isPublished, sharedGroups, ...people }));
        onRowChanged?.(meeting.id, { isPublished, sharedGroups });
    };
    return (
        <>
            <ItemHomeControl
                kind="meeting" id={meeting.id} name={meeting.title || t('meetings.untitled', 'Untitled meeting')}
                project={projectId ? { id: projectId, name: projectName } : null}
                isOwner={isOwner} me={viewer.id} meName={viewer.name}
                meetingPeople={isOwner ? meeting.sharedWithPeople : undefined}
                home={home} {...readerWords}
                people={isOwner ? undefined : meetingSharePeople(meeting, viewer, t('meetings_page.owner', 'Owner'))}
                overlay={overlay} onOverlayChange={onOverlayChange}
                onChanged={onChanged}
                onEditAudience={() => setAudienceOpen(true)}
            />
            {audienceOpen && <MeetingAudienceDialog meeting={meeting} onClose={() => setAudienceOpen(false)} onChange={onAudience} />}
        </>
    );
}
