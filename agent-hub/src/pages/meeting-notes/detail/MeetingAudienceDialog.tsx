import { useState } from 'react';
import { useOrgGroupsQuery } from '@/api/queries/orgGroups';
import AudienceRows from '@/components/shared/AudienceRows';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import * as api from '@/api/transcriptionsApi';
import { errorMessage } from '@/utils/caughtError';
import type { OrgGroup } from '@/components/shared/VisibilityCapsule.types';
import type { MeetingNote } from './meetingDetailTypes';

const NO_GROUPS: OrgGroup[] = [];

/** What a save reports back: the publish state, and the people when "Personal" cleared them. */
export interface MeetingAudienceChange {
    isPublished: boolean;
    sharedGroups: string[];
    sharedWith?: string[];
    sharedWithPeople?: { id: string; name: string }[];
}

interface MeetingAudienceDialogProps {
    meeting: MeetingNote;
    onClose: () => void;
    onChange: (audience: MeetingAudienceChange) => void;
}

/**
 * Behind "Change who can open this…" in the meeting's Share dialog: Personal,
 * the whole organisation or groups. The people a meeting is shared with by name
 * are the Share dialog's own list. Every choice is written at once
 * (PATCH /publish) and reported back through `onChange`, so the page and the
 * library row agree; a failed save toasts and leaves the note as it was.
 */
export default function MeetingAudienceDialog({ meeting, onClose, onChange }: MeetingAudienceDialogProps) {
    const { t } = useTranslation();
    const [saving, setSaving] = useState(false);
    const orgGroups: OrgGroup[] = useOrgGroupsQuery(true).data ?? NO_GROUPS;
    const isPublished = !!meeting.isPublished;
    const sharedGroups = Array.isArray(meeting.sharedGroups) ? meeting.sharedGroups : [];

    const save = async (nextPublished: boolean, groups: string[]) => {
        if (saving) return;
        setSaving(true);
        try {
            const nextGroups = nextPublished ? groups : [];
            const data = await api.publishTranscription(meeting.id, nextPublished, nextGroups);
            onChange({
                isPublished: !!data.isPublished,
                sharedGroups: Array.isArray(data.sharedGroups) ? data.sharedGroups : nextGroups,
                ...(nextPublished ? {} : { sharedWith: [], sharedWithPeople: [] }),
            });
        } catch (e) {
            toast.error(`${t('meeting_notes.publish_failed', 'Publish failed')}: ${errorMessage(e)}`);
        } finally {
            setSaving(false);
        }
    };
    // Ticking a group while Personal publishes the note: groups only make sense once it is shared.
    const toggleGroup = (gid: string) => save(true, sharedGroups.includes(gid) ? sharedGroups.filter((g) => g !== gid) : [...sharedGroups, gid]);

    return (
        <Dialog
            open
            onClose={onClose}
            title={t('meetings_flow.audience_title', 'Who can open this meeting')}
            description={t('meetings_flow.audience_description', 'Choose who may read its notes, transcript and recording.')}
            cancelLabel={t('meetings_flow.audience_done', 'Done')}
        >
            <AudienceRows
                t={t}
                agent={meeting}
                isPublished={isPublished}
                sharedGroups={sharedGroups}
                orgGroups={orgGroups}
                confirmWidening
                disabled={saving}
                onSetPersonal={() => { void save(false, []); }}
                onSetEntireOrg={() => { void save(true, []); }}
                onToggleGroup={(gid: string) => { void toggleGroup(gid); }}
                hint={t('meetings_flow.audience_hint', 'Personal also stops sharing with the people you added by name.')}
            />
        </Dialog>
    );
}
