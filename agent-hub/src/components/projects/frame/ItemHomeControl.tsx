// The home chip of one item with the Share dialog and the move behind it: the
// piece a meeting, document, notebook or chat page puts in its PageHeader's
// `home` slot. The chip's text is who can open the item (private, the people
// it is shared with, or the project and its member count), the dialog lists
// them and moves the item to or out of a project with the confirmations.
//
//   <PageHeader home={<ItemHomeControl kind="meeting" id={note.id} name={note.title}
//       project={note.projectId ? { id: note.projectId, name: projectName } : null}
//       isOwner={note.isOwner} meetingPeople={note.sharedWithPeople} me={user.id} meName={user.name} />} />

import { useCallback, useMemo, useState } from 'react';
import { apiClient } from '@/api/client';
import { setMeetingSharedWith, type MeetingPerson } from '@/api/meetingSharingApi';
import { useProjectMembersQuery } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { HomeChip, type ItemHome } from '@/ui/HomeChip';
import { ShareDialog, type ShareCandidate, type SharePerson } from '@/ui/ShareDialog';
import { MoveOutDialog, MoveToProjectDialog, type MovableKind } from './MoveHomeDialogs';
import { memberCountOf, peopleOf } from './useProjectShare';

export type HomeItemKind = MovableKind | 'chat';

export interface ItemHomeControlProps {
    kind: HomeItemKind;
    id: string;
    name: string;
    /** The project the item lives in, or null when it is private. */
    project: { id: string; name: string } | null;
    /** Only the owner moves an item or changes who it is shared with. */
    isOwner: boolean;
    me: string | null | undefined;
    meName?: string;
    /** A private meeting's colleagues it is shared with (meetings share by name, as readers). */
    meetingPeople?: MeetingPerson[];
    /** After a move or a sharing change, so the page can reload the item. */
    onChanged?: () => void;
}

/** Colleagues for a private meeting's picker: suggestions without a query, a search with one. */
async function searchMeetingPeople(meetingId: string, q: string): Promise<ShareCandidate[]> {
    const body = await apiClient.get<{ users?: Array<{ id: string; name: string }> }>(`/api/transcriptions/${encodeURIComponent(meetingId)}/principals`, {
        query: q.length >= 2 ? { q } : {}, retry: false,
    });
    return (body?.users || []).map((u) => ({ id: u.id, name: u.name }));
}

function usePrivatePeople(props: ItemHomeControlProps, shared: MeetingPerson[]): SharePerson[] {
    const { t } = useTranslation();
    return useMemo(() => [
        ...(props.isOwner ? [{ id: props.me || 'me', name: props.meName || t('project_content.you', 'You'), role: 'owner' as const, isYou: true }] : []),
        ...shared.map((p) => ({ id: p.id, name: p.name, role: 'viewer' as const, isYou: p.id === props.me })),
    ], [props.isOwner, props.me, props.meName, shared, t]);
}

function homeOf(project: ItemHomeControlProps['project'], memberCount: number | undefined, sharedCount: number): ItemHome {
    if (project) return { kind: 'project', projectName: project.name, memberCount };
    return sharedCount > 0 ? { kind: 'people', count: sharedCount + 1 } : { kind: 'private' };
}

function MoveDialog({ kind, id, name, project, onClose, onMoved }: {
    kind: MovableKind; id: string; name: string; project: ItemHomeControlProps['project']; onClose: () => void; onMoved?: () => void;
}) {
    if (project) return <MoveOutDialog projectId={project.id} projectName={project.name} kind={kind} id={id} name={name} onClose={onClose} onMoved={onMoved} />;
    return <MoveToProjectDialog kind={kind} id={id} name={name} onClose={onClose} onMoved={() => onMoved?.()} />;
}

export default function ItemHomeControl(props: ItemHomeControlProps) {
    const { kind, id, name, project, isOwner, me, onChanged } = props;
    const [open, setOpen] = useState<'share' | 'move' | null>(null);
    const [shared, setShared] = useState<MeetingPerson[]>(props.meetingPeople || []);
    const members = useProjectMembersQuery(project?.id);
    const { t } = useTranslation();
    const privatePeople = usePrivatePeople(props, shared);
    const people = project ? peopleOf(members.data, me, t) : privatePeople;
    const home = homeOf(project, memberCountOf(members.data), shared.length);
    const meetingSharing = kind === 'meeting' && !project && isOwner;
    const save = useCallback(async (ids: string[]) => {
        const res = await setMeetingSharedWith(id, ids);
        setShared(res.sharedWithPeople);
        onChanged?.();
    }, [id, onChanged]);
    const movable = isOwner && kind !== 'chat';

    return (
        <>
            <HomeChip home={home} onClick={() => setOpen('share')} />
            <ShareDialog
                open={open === 'share'} onClose={() => setOpen(null)} itemName={name} home={home} people={people}
                canManage={meetingSharing}
                roleChoices={['viewer']}
                searchPeople={meetingSharing ? (q) => searchMeetingPeople(id, q) : undefined}
                onAddPerson={meetingSharing ? (personId) => save([...shared.map((p) => p.id), personId]) : undefined}
                onRemovePerson={meetingSharing ? (personId) => save(shared.map((p) => p.id).filter((x) => x !== personId)) : undefined}
                onMoveHome={movable ? () => setOpen('move') : undefined}
            />
            {open === 'move' && kind !== 'chat' && (
                <MoveDialog kind={kind} id={id} name={name} project={project} onClose={() => setOpen(null)} onMoved={onChanged} />
            )}
        </>
    );
}
