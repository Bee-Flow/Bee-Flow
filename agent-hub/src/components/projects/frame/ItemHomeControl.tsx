// The home chip of one item with the Share dialog and the move behind it: the
// piece a meeting, document, notebook or chat page puts in its PageHeader's
// `home` slot. The chip's text is who can open the item (private, the people
// it is shared with, or the project and its member count), the dialog lists
// them and moves the item to or out of a project with the confirmations.
//
//   <PageHeader home={<ItemHomeControl kind="meeting" id={note.id} name={note.title}
//       project={note.projectId ? { id: note.projectId, name: projectName } : null}
//       isOwner={note.isOwner} meetingPeople={note.sharedWithPeople} me={user.id} meName={user.name} />} />
//
// What an area knows beyond that it passes in: `home` and `people` for an item
// outside a project (the whole organisation, groups, the owner's name),
// `onMove` for its own "Move to project…" (a folder picker, say) and
// `onEditAudience` for its own audience editor. A page that opens the dialogs
// from elsewhere too (a menu's "Move to project…") holds `overlay` itself.

import { useCallback, useMemo, useState } from 'react';
import { apiClient } from '@/api/client';
import { setMeetingSharedWith, type MeetingPerson } from '@/api/meetingSharingApi';
import { useProjectMembersQuery, type ProjectMembers } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { HomeChip, type ItemHome } from '@/ui/HomeChip';
import { ShareDialog, type ShareCandidate, type ShareDialogProps, type SharePerson } from '@/ui/ShareDialog';
import { MoveOutDialog, MoveToProjectDialog, type MovableKind } from './MoveHomeDialogs';
import { memberCountOf, peopleOf } from './useProjectShare';

type HomeItemKind = MovableKind | 'chat';
type T = ReturnType<typeof useTranslation>['t'];

/** The dialog the control has open: who can open the item, or where it moves. */
export type HomeOverlay = 'share' | 'move' | null;

/** What changed, for the page that shows the item. */
export interface HomeChange {
    /** A private meeting's colleagues after the owner added or removed one. */
    meetingPeople?: MeetingPerson[];
    /** The item moved: the project it lives in now, or null when it became private. */
    projectId?: string | null;
}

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
    /** Outside a project, the area's own reading of who can open it (the whole organisation, groups); else people are counted. */
    home?: ItemHome;
    /** Outside a project, the area's own list of who can open it; else the owner and the meeting's colleagues. */
    people?: SharePerson[];
    /** The area's own words for the chip and the dialog, where `home` alone does not say it (a reader: who shared it with them). */
    homeLabel?: string;
    /** The area's own sentence in the dialog, where `people` is not everyone who can open it. */
    shareSentence?: string;
    /** The area's own "Move to project…" (its confirmation, its folder picker), for an item outside a project; a chat's, also inside one. */
    onMove?: () => void;
    /** The area's own audience editor (organisation, groups, roles), for whoever may change it. */
    onEditAudience?: () => void;
    /** The open dialog, when the page opens it too (a menu's "Move to project…"); else the control keeps it. */
    overlay?: HomeOverlay;
    onOverlayChange?: (overlay: HomeOverlay) => void;
    /** After a move or a sharing change, so the page can show the item as it is now. */
    onChanged?: (change: HomeChange) => void;
    /** Show no chip while the item is private (the open chat's title: "Private" is the default, not news); the Share dialog stays reachable through `overlay`. */
    hideChipWhenPrivate?: boolean;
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

function MoveDialog({ kind, id, name, project, namedReaders, onClose, onMoved }: {
    kind: MovableKind; id: string; name: string; project: ItemHomeControlProps['project'];
    /** How many people a meeting is shared with by name: they keep it after the move out. */
    namedReaders?: number;
    onClose: () => void; onMoved?: (projectId: string | null) => void;
}) {
    if (project) {
        return <MoveOutDialog projectId={project.id} projectName={project.name} kind={kind} id={id} name={name} namedReaders={namedReaders} onClose={onClose} onMoved={() => onMoved?.(null)} />;
    }
    return <MoveToProjectDialog kind={kind} id={id} name={name} onClose={onClose} onMoved={(target) => onMoved?.(target.id)} />;
}

/** The open dialog: the page's when it holds it, else the control's own. */
function useOverlay(props: Pick<ItemHomeControlProps, 'overlay' | 'onOverlayChange'>): [HomeOverlay, (next: HomeOverlay) => void] {
    const [own, setOwn] = useState<HomeOverlay>(null);
    const { overlay, onOverlayChange } = props;
    const set = useCallback((next: HomeOverlay) => { setOwn(next); onOverlayChange?.(next); }, [onOverlayChange]);
    return [overlay === undefined ? own : overlay, set];
}

/**
 * A filed meeting keeps the people it was shared with by name: they are listed after the project's members (who are
 * managed in the project, not here), so the dialog shows everyone who can open it.
 */
function filedMeetingPeople(members: ProjectMembers | undefined, shared: MeetingPerson[], me: string | null | undefined, t: T): SharePerson[] {
    const inProject = peopleOf(members, me, t).map((p) => ({ ...p, removable: false }));
    if (!members) return inProject;
    const memberIds = new Set([members.ownerId, ...members.members.filter((m) => m.sharedWithType === 'user').map((m) => m.sharedWithId)]);
    const named = shared.filter((p) => !memberIds.has(p.id)).map((p): SharePerson => ({
        id: p.id, name: p.name, role: 'viewer', isYou: p.id === me, byName: true,
        detail: t('project_frame.share.named_detail', 'Shared with by name'),
    }));
    return [...inProject, ...named];
}

/** Who can open the item and what the chip says: the project's members, or what the area and the meeting's own list say. */
function useHomeFacts(props: ItemHomeControlProps, shared: MeetingPerson[]): { home: ItemHome; people: SharePerson[] } {
    const { project, me } = props;
    const { t } = useTranslation();
    const members = useProjectMembersQuery(project?.id);
    const privatePeople = usePrivatePeople(props, shared);
    if (project) {
        const people = props.kind === 'meeting' ? filedMeetingPeople(members.data, shared, me, t) : peopleOf(members.data, me, t);
        return { home: homeOf(project, memberCountOf(members.data), 0), people };
    }
    return { home: props.home || homeOf(null, undefined, shared.length), people: props.people || privatePeople };
}

type Sharing = Pick<ShareDialogProps, 'canManage' | 'searchPeople' | 'onAddPerson' | 'onRemovePerson'>;

/**
 * A meeting's own sharing, for its owner: the picker and the two writes. Filed in a project, the owner only narrows
 * the list of people it was shared with by name. Nothing to manage for anything else.
 */
function useMeetingSharing(props: ItemHomeControlProps, shared: MeetingPerson[], setShared: (people: MeetingPerson[]) => void): Sharing {
    const { kind, id, project, isOwner, onChanged } = props;
    const save = useCallback(async (ids: string[]) => {
        const res = await setMeetingSharedWith(id, ids);
        setShared(res.sharedWithPeople);
        onChanged?.({ meetingPeople: res.sharedWithPeople });
    }, [id, onChanged, setShared]);
    if (kind !== 'meeting' || !isOwner) return { canManage: false };
    const onRemovePerson = (personId: string) => save(shared.map((p) => p.id).filter((x) => x !== personId));
    if (project) return { canManage: true, onRemovePerson };
    return {
        canManage: true,
        searchPeople: (q) => searchMeetingPeople(id, q),
        onAddPerson: (personId) => save([...shared.map((p) => p.id), personId]),
        onRemovePerson,
    };
}

/**
 * The dialog's two ways out, for the owner: the move (the area's own question for an item outside a project,
 * else the control's; out of a project is always the same question) and the area's audience editor.
 */
function homeActions(props: ItemHomeControlProps, setOpen: (next: HomeOverlay) => void) {
    const { kind, project, isOwner, onMove, onEditAudience } = props;
    // A chat is not moved by the shared dialogs (it is filed, not shared): its page brings its own, for a chat in a project too.
    const ownMove = onMove && (!project || kind === 'chat') ? onMove : null;
    const move = () => { if (ownMove) { setOpen(null); ownMove(); } else setOpen('move'); };
    const editAudience = () => { setOpen(null); onEditAudience?.(); };
    return {
        asksItself: !ownMove,
        onMoveHome: isOwner && (kind !== 'chat' || ownMove) ? move : undefined,
        onEditAudience: isOwner && !project && onEditAudience ? editAudience : undefined,
    };
}

export default function ItemHomeControl(props: ItemHomeControlProps) {
    const { kind, id, name, project, onChanged, meetingPeople } = props;
    const [open, setOpen] = useOverlay(props);
    const [shared, setShared] = useState<MeetingPerson[]>(meetingPeople || []);
    // The page's list wins when it changes (another control shared the meeting, or the page reloaded it).
    useAdjustOnChange([meetingPeople], () => setShared(meetingPeople || []));
    const { home, people } = useHomeFacts(props, shared);
    const sharing = useMeetingSharing(props, shared, setShared);
    const actions = homeActions(props, setOpen);

    return (
        <>
            {!(props.hideChipWhenPrivate && home.kind === 'private') && <HomeChip home={home} label={props.homeLabel} onClick={() => setOpen('share')} />}
            <ShareDialog
                open={open === 'share'} onClose={() => setOpen(null)} itemName={name} home={home} people={people}
                homeText={props.homeLabel} sentence={props.shareSentence}
                roleChoices={['viewer']} {...sharing}
                onMoveHome={actions.onMoveHome} onEditAudience={actions.onEditAudience}
            />
            {open === 'move' && kind !== 'chat' && actions.asksItself && (
                <MoveDialog kind={kind} id={id} name={name} project={project} namedReaders={kind === 'meeting' ? shared.length : undefined}
                    onClose={() => setOpen(null)} onMoved={(projectId) => onChanged?.({ projectId })} />
            )}
        </>
    );
}
