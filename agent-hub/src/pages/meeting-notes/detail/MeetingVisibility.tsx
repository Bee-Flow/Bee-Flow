import { Users } from 'lucide-react';
import { useState } from 'react';
import { useOrgGroupsQuery } from '@/api/queries/orgGroups';
import VisibilityCapsule from '@/components/shared/VisibilityCapsule';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import * as api from '@/api/transcriptionsApi';
import { errorMessage } from '@/utils/caughtError';
import type { OrgGroup } from '@/components/shared/VisibilityCapsule.types';
import type { MeetingNote } from './meetingDetailTypes';
import MeetingPeopleSection from './MeetingPeopleSection';
import type { MeetingPerson } from '@/api/transcriptionsApi';

const NO_GROUPS: OrgGroup[] = [];
const NO_PEOPLE: MeetingPerson[] = [];

/** What the capsule reports back after a save: the publish state, and the people when those changed. */
export interface MeetingAudienceChange {
    isPublished: boolean;
    sharedGroups: string[];
    sharedWith?: string[];
    sharedWithPeople?: MeetingPerson[];
}

interface MeetingVisibilityProps {
    meeting?: MeetingNote | null;
    canManage?: boolean;
    onChange?: (audience: MeetingAudienceChange) => void;
}

/**
 * The meeting's "who can see this" capsule — the shared VisibilityCapsule
 * (Track 0.3) in its 32px header variant, CONTROLLED by this wrapper.
 * Replaces detail/PublishMenu.jsx, which was the third hand-inlined copy of
 * the Personal / Org / Groups menu (borrowing `kb_detail.*` keys, an emerald
 * trigger, an unportalled popover).
 *
 * State lives in the note (`meeting.isPublished` / `meeting.sharedGroups`);
 * every transition PATCHes `/publish` and reports the server's answer back
 * through `onChange({ isPublished, sharedGroups })` so the detail and the
 * library row agree. A failed save toasts and leaves the note as it was —
 * no optimistic flip that the next refresh would silently undo.
 *
 * Non-owners get the capsule disabled: the audience is still readable, the
 * trigger simply cannot open. A colleague the note is shared with by name
 * reads "Shared with you by <owner>" instead.
 *
 * People (`sharedWithPeople`: the invited colleagues of an import, or the ones
 * the owner chose) are an audience next to the publish state: the capsule names
 * them, the panel lists them with a remove button and a search to add one, and
 * "Personal" says it takes their access away. Only you is shown only when
 * nobody is on that list.
 */
export default function MeetingVisibility({ meeting, canManage = true, onChange }: MeetingVisibilityProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const orgGroups: OrgGroup[] = useOrgGroupsQuery(canManage).data ?? NO_GROUPS;
    const people = canManage && Array.isArray(meeting?.sharedWithPeople) ? meeting.sharedWithPeople : NO_PEOPLE;

    if (!canManage && meeting?.sharedWithYou && meeting.sharedBy?.name) {
        return (
            <span data-testid="visibility-shared-with-you"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] text-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)]">
                <Users size={14} aria-hidden="true" />
                {t('meeting_notes.shared_with_you_by', 'Shared with you by {name}', { name: meeting.sharedBy.name })}
            </span>
        );
    }

    // A note in a project is open to the members of that project and to nobody else, so who can see it is not
    // a choice here: it is not Personal, and it cannot be opened to the organisation or to groups.
    if (meeting?.projectId) {
        const why = t('visibility.project_locked', 'This note is in a project, so it is open to the whole project and cannot be shared another way. Take it out of the project to change that.');
        // The attendees of an import keep their access next to the project: say so.
        const names = people.map((p) => p.name).join(', ');
        const title = people.length ? `${why} ${t('meeting_notes.project_plus_people_hint', 'Also open to: {names}.', { names })}` : why;
        return (
            <span title={title} aria-label={`${t('visibility.project', 'Project')}. ${title}`} data-testid="visibility-project-locked"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] text-[12px] border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] cursor-not-allowed">
                <Users size={14} aria-hidden="true" />
                {people.length === 1 && t('meeting_notes.project_plus_person', 'Project members + {name}', { name: people[0].name })}
                {people.length > 1 && t('meeting_notes.project_plus_people', 'Project members + {count} people', { count: people.length })}
                {people.length === 0 && t('visibility.project_members', 'Project members')}
            </span>
        );
    }

    const isPublished = !!meeting?.isPublished;
    const sharedGroups = Array.isArray(meeting?.sharedGroups) ? meeting.sharedGroups : [];

    async function save(nextPublished: boolean, groups: string[]) {
        if (!meeting?.id || saving) return;
        const nextGroups = nextPublished ? (groups || []) : [];
        setSaving(true);
        try {
            const data = await api.publishTranscription(meeting.id, nextPublished, nextGroups);
            onChange?.({
                isPublished: !!data.isPublished,
                sharedGroups: Array.isArray(data.sharedGroups) ? data.sharedGroups : nextGroups,
                // Personal also takes the people's access away (the server clears the list).
                ...(nextPublished ? {} : { sharedWith: [], sharedWithPeople: [] }),
            });
        } catch (e) {
            toast.error(`${t('meeting_notes.publish_failed', 'Publish failed')}: ${errorMessage(e)}`);
        } finally {
            setSaving(false);
        }
    }

    async function savePeople(next: MeetingPerson[]) {
        if (!meeting?.id || saving) return;
        setSaving(true);
        try {
            const data = await api.setMeetingSharedWith(meeting.id, next.map((p) => p.id));
            onChange?.({ isPublished, sharedGroups, sharedWith: data.sharedWith, sharedWithPeople: data.sharedWithPeople });
        } catch (e) {
            toast.error(`${t('meeting_notes.people_failed', 'Sharing with people failed')}: ${errorMessage(e)}`);
        } finally {
            setSaving(false);
        }
    }

    const toggleGroup = (gid: string) => {
        const next = sharedGroups.includes(gid)
            ? sharedGroups.filter((g) => g !== gid)
            : [...sharedGroups, gid];
        // Ticking a group while Personal flips the note to published — groups
        // only make sense once shared (the KB / Agent menu semantics).
        save(true, next);
    };

    return (
        <VisibilityCapsule
            t={t}
            agent={meeting}
            variant="capsule"
            anchored
            confirmWidening
            open={open}
            onToggle={() => setOpen((v) => !v)}
            onClose={() => setOpen(false)}
            isPublished={isPublished}
            sharedGroups={sharedGroups}
            orgGroups={orgGroups}
            onSetPersonal={() => { setOpen(false); save(false, []); }}
            onSetEntireOrg={() => { setOpen(false); save(true, []); }}
            onToggleGroup={toggleGroup}
            sharedPeople={people}
            extraSection={canManage && meeting?.id
                ? <MeetingPeopleSection meetingId={meeting.id} people={people} saving={saving} onChange={savePeople} />
                : null}
            disabled={!canManage || saving}
        />
    );
}
