// The people and groups of one organisation, for the picker that hands out a role.

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';

export interface RoleSubject { id: string; name: string; detail?: string }

interface UserRow { id: string; displayName?: string; username?: string; email?: string; isSystem?: boolean }
interface GroupRow { id: string; name?: string }

export function useRoleSubjects(orgId: string | null, enabled: boolean) {
    const query = useQuery<{ users: RoleSubject[]; groups: RoleSubject[] }, Error>({
        queryKey: ['orgAdmin', 'orgRolesV2', 'subjects', orgId],
        enabled,
        retry: false,
        staleTime: 30_000,
        queryFn: async () => {
            const q = { scope: 'admin', orgId: orgId || undefined };
            const [users, groups] = await Promise.all([
                apiJson<'GET /auth/users', UserRow[]>('GET /auth/users', { query: q }),
                apiJson<'GET /auth/groups', GroupRow[]>('GET /auth/groups', { query: q }),
            ]);
            return {
                users: (Array.isArray(users) ? users : []).filter((u) => !u.isSystem)
                    .map((u) => ({ id: u.id, name: u.displayName || u.username || u.email || u.id, detail: u.email })),
                groups: (Array.isArray(groups) ? groups : []).map((g) => ({ id: g.id, name: g.name || g.id })),
            };
        },
    });
    return { users: query.data?.users ?? [], groups: query.data?.groups ?? [], loading: query.isPending && enabled };
}
