import type { ProjectMembers } from '@/api/queries/projects';

/** True when the project is known to hold nobody but the reader (no colleague, no group). */
export function aloneIn(members: ProjectMembers | undefined, me: string | null | undefined): boolean {
    if (!members || !me) return false;
    return members.ownerId === me && members.members.every(m => m.sharedWithType === 'user' && m.sharedWithId === me);
}
