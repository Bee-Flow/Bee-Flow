/**
 * Who is on a project, in words. Member rows carry only ids; the member list
 * names the owner and the people and groups of the project's own
 * organisation (never by e-mail address), and these fall back to the kind of
 * member for anyone it does not name.
 */

import type { TranslateFn } from '@/core/i18n';

import type { ProjectMembers, ProjectRole, ProjectShare } from './types';

export type ShareRef = Pick<ProjectShare, 'sharedWithId' | 'sharedWithType'>;
export type NameFor = (share: ShareRef) => string | null;

export function nameResolver(members: Pick<ProjectMembers, 'people' | 'groups'> | null | undefined): NameFor {
    return (share) => {
        const names = share.sharedWithType === 'group' ? members?.groups : members?.people;
        return names?.[share.sharedWithId] ?? null;
    };
}

/** A member row's title: "You", their name, or what kind of member they are. */
export function memberTitle(share: ProjectShare, meId: string | undefined, nameFor: NameFor, t: TranslateFn): string {
    if (share.sharedWithType === 'user' && share.sharedWithId === meId) return t('mobile.projects.you', 'You');
    const name = nameFor(share);
    if (name) return name;
    return share.sharedWithType === 'group'
        ? t('forms.share.audience_group_short', 'A group')
        : t('mobile.projects.a_colleague', 'A colleague');
}

/** The role in words, the web's own labels. */
export function roleLabel(role: ProjectRole, t: TranslateFn): string {
    if (role === 'owner') return t('solutions.card_role_owner', 'owner');
    if (role === 'editor') return t('solutions.card_role_editor', 'editor');
    return t('solutions.card_role_viewer', 'viewer');
}

/** The caller's own share on this project, when they are on it as a PERSON (they can leave). */
export function ownShare(members: readonly ProjectShare[], meId: string | undefined): ProjectShare | null {
    if (!meId) return null;
    return members.find((m) => m.sharedWithType === 'user' && m.sharedWithId === meId) ?? null;
}

/**
 * Who a task in this project can be given to: the owner and every person on
 * it (a group is not given tasks), by name, "You" for the caller.
 */
export function taskPeople(members: ProjectMembers | null | undefined, meId: string | undefined, t: TranslateFn): { id: string; name: string }[] {
    if (!members) return [];
    const ids = [members.ownerId, ...members.members.filter((m) => m.sharedWithType === 'user').map((m) => m.sharedWithId)];
    return [...new Set(ids.filter(Boolean))].map((id) => ({
        id,
        name: id === meId ? t('mobile.projects.you', 'You') : (members.people[id] ?? t('mobile.projects.a_colleague', 'A colleague')),
    }));
}
