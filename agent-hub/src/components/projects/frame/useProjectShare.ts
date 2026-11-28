// The project's side of the one Share dialog (ui/ShareDialog): its members as
// people with a role by name, and the existing member routes behind add,
// change and remove (with an Undo before it happens). Groups ride along as
// one row each, with how many people they hold.

import { useCallback, useMemo, useState } from 'react';
import { apiClient } from '@/api/client';
import {
    useChangeMemberRole, useInviteMember, useProjectMembersQuery, useRemoveMember,
    type Project, type ProjectMembers, type ProjectPrincipals, type ProjectRole,
} from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { ItemHome } from '@/ui/HomeChip';
import type { ShareCandidate, ShareDialogProps, SharePerson, ShareRole } from '@/ui/ShareDialog';
import { projectErrorText } from '../workspace/projectErrorText';

type T = ReturnType<typeof useTranslation>['t'];

/** Who is in the project, as Share dialog rows: the owner first, then everyone with their role. */
export function peopleOf(members: ProjectMembers | undefined, me: string | null | undefined, t: T): SharePerson[] {
    if (!members) return [];
    const owner: SharePerson[] = members.ownerId ? [{
        id: 'owner', name: members.people[members.ownerId]?.name || t('project_frame.share.owner_unknown', 'The owner'),
        role: 'owner', isYou: members.ownerId === me,
    }] : [];
    const groupDetail = (count: number | undefined) => {
        if (typeof count !== 'number') return undefined;
        return count === 1 ? t('project_frame.share.people_one', '1 person') : t('project_frame.share.people_other', '{count} people', { count });
    };
    const rest = members.members.map((m): SharePerson => (m.sharedWithType === 'group'
        ? {
            id: m.id, name: members.groups[m.sharedWithId]?.name || t('project_frame.share.group_unknown', 'A group'), role: m.permission, group: true,
            detail: groupDetail(members.groups[m.sharedWithId]?.memberCount),
        }
        : { id: m.id, name: members.people[m.sharedWithId]?.name || t('project_frame.share.person_unknown', 'A former colleague'), role: m.permission, isYou: m.sharedWithId === me }));
    return [...owner, ...rest];
}

/** How many people are in the project: the owner and every user member (groups count as members of their own). */
export function memberCountOf(members: ProjectMembers | undefined): number | undefined {
    if (!members) return undefined;
    return new Set([members.ownerId, ...members.members.filter((m) => m.sharedWithType === 'user').map((m) => m.sharedWithId)].filter(Boolean)).size;
}

export function projectHome(project: Pick<Project, 'name'>, members: ProjectMembers | undefined): ItemHome {
    return { kind: 'project', projectName: project.name, memberCount: memberCountOf(members) };
}

/** May this reader add people? The owner always; an editor while the owner lets editors invite. */
export function canInviteTo(project: Project, role: ProjectRole): boolean {
    if (project.archivedAt) return false;
    return role === 'owner' || (role === 'editor' && project.editorsCanInvite !== false);
}

/** Everything the Share dialog needs for one project. */
export function useProjectShare(project: Project, role: ProjectRole, me: string | null | undefined): Omit<ShareDialogProps, 'open' | 'onClose'> {
    const { t } = useTranslation();
    const members = useProjectMembersQuery(project.id);
    const invite = useInviteMember(project.id);
    const change = useChangeMemberRole(project.id);
    const remove = useRemoveMember(project.id);
    // Removing waits for the Undo of its toast: until then the row is only hidden.
    const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
    const people = useMemo(() => peopleOf(members.data, me, t).filter((p) => !leaving.has(p.id)), [members.data, me, t, leaving]);
    const keep = useCallback((memberId: string) => setLeaving((was) => { const next = new Set(was); next.delete(memberId); return next; }), []);
    const owner = role === 'owner' && !project.archivedAt;
    const fail = useCallback((e: unknown) => new Error(projectErrorText(t, e)), [t]);

    const searchPeople = useCallback(async (q: string): Promise<ShareCandidate[]> => {
        const body = await apiClient.get<Partial<ProjectPrincipals>>(`/api/projects/${encodeURIComponent(project.id)}/principals`, {
            query: q.length >= 2 ? { q } : {}, retry: false,
        });
        const taken = new Set((members.data?.members || []).map((m) => `${m.sharedWithType}:${m.sharedWithId}`));
        if (members.data?.ownerId) taken.add(`user:${members.data.ownerId}`);
        const users = (body?.users || []).map((u): ShareCandidate => ({ id: `user:${u.id}`, name: u.name }));
        const groups = (body?.groups || []).map((g): ShareCandidate => ({
            id: `group:${g.id}`, name: g.name, group: true,
            detail: g.memberCount === 1 ? t('project_frame.share.people_one', '1 person') : t('project_frame.share.people_other', '{count} people', { count: g.memberCount }),
        }));
        return [...users, ...groups].filter((c) => !taken.has(c.id));
    }, [project.id, members.data, t]);

    return {
        itemName: project.name,
        linkUrl: `${window.location.origin}/app/projects/${encodeURIComponent(project.id)}`,
        home: projectHome(project, members.data),
        people,
        canManage: canInviteTo(project, role),
        roleChoices: ['editor', 'viewer'],
        searchPeople,
        onAddPerson: async (candidateId: string, r: ShareRole) => {
            const [type, ...rest] = candidateId.split(':');
            try {
                await invite.mutateAsync({ sharedWithType: type === 'group' ? 'group' : 'user', sharedWithId: rest.join(':'), permission: r === 'viewer' ? 'viewer' : 'editor' });
            } catch (e) { throw fail(e); }
        },
        onChangeRole: owner ? async (memberId: string, r: ShareRole) => {
            try { await change.mutateAsync({ memberId, role: r === 'viewer' ? 'viewer' : 'editor' }); } catch (e) { throw fail(e); }
        } : undefined,
        onRemovePerson: owner ? async (memberId: string) => {
            const name = people.find((p) => p.id === memberId)?.name || t('project_frame.share.person_unknown', 'A former colleague');
            setLeaving((was) => new Set(was).add(memberId));
            toast.undoable({
                message: t('project_home.members.removed', '{name} removed from the project', { name }),
                undoLabel: t('project_reach.undo', 'Undo'),
                onUndo: () => keep(memberId),
                onExpire: () => {
                    remove.mutateAsync(memberId)
                        .catch((e: unknown) => toast.error(projectErrorText(t, e)))
                        .finally(() => keep(memberId));
                },
            });
        } : undefined,
    };
}
