import type { ItemHome } from '@/ui/HomeChip';
import type { SharePerson } from '@/ui/ShareDialog';
import type { MeetingNote } from './meetingDetailTypes';

/**
 * Where a meeting lives, for the home chip next to its title: its project, the
 * whole organisation, the people and groups it is shared with, or only its
 * owner. The project's name comes from the caller (the note carries the id;
 * while the name loads the caller passes a plain "Project").
 */
export function meetingHome(
    meeting: { projectId?: unknown } & Pick<MeetingNote, 'isPublished' | 'sharedGroups' | 'sharedWithPeople' | 'isOwner' | 'sharedWithYou'>, projectName: string,
): ItemHome {
    if (typeof meeting.projectId === 'string' && meeting.projectId) return { kind: 'project', projectName };
    const groups = Array.isArray(meeting.sharedGroups) ? meeting.sharedGroups.length : 0;
    const people = Array.isArray(meeting.sharedWithPeople) ? meeting.sharedWithPeople.length : 0;
    if (meeting.isPublished && groups === 0) return { kind: 'organisation' };
    if (groups + people > 0) return { kind: 'people', count: groups + people };
    // A reader gets no list of the others: shared with them by name, it is at least its owner and them.
    if (sharedWithReader(meeting)) return { kind: 'people', count: 2 };
    return { kind: 'private' };
}

/** A colleague it was shared with by name, reading it: they see who shared it, not who else has it. */
export function sharedWithReader(meeting: Pick<MeetingNote, 'isOwner' | 'sharedWithYou'>): boolean {
    return meeting.isOwner === false && meeting.sharedWithYou === true;
}

/**
 * Who can open the meeting, by name and role, for the Share dialog: the owner
 * (the viewer when they own it, else who shared it), then the people it is
 * shared with, who read it (Viewer).
 */
export function meetingSharePeople(meeting: MeetingNote, viewer: { id: string | null | undefined; name: string }, ownerLabel: string): SharePerson[] {
    const owner: SharePerson | null = meeting.isOwner !== false
        ? { id: viewer.id || 'owner', name: viewer.name || ownerLabel, role: 'owner' }
        : meeting.sharedBy?.name ? { id: 'owner', name: meeting.sharedBy.name, role: 'owner' } : null;
    const people = (meeting.sharedWithPeople || [])
        .filter((p) => p && p.id && p.id !== owner?.id)
        .map((p): SharePerson => ({ id: p.id, name: p.name, role: 'viewer' }));
    const reader: SharePerson[] = sharedWithReader(meeting) && !people.some((p) => p.id === viewer.id)
        ? [{ id: viewer.id || 'me', name: viewer.name, role: 'viewer', isYou: true }] : [];
    return owner ? [owner, ...people, ...reader] : [...people, ...reader];
}
