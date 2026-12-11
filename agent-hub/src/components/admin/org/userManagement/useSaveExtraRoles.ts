// The second write of a user or group form: the additional roles. The main role
// goes through the user or group itself; this one only runs when the admin
// changed the additional roles, and answers a refusal in plain words.

import { useOrgRoleWrites } from '@/api/queries/orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';
import { roleRefusalText } from './roleOptions';

export interface SaveExtraRoles {
    /** Save the additional roles of a user; the refusal in words, or null (also when nothing was changed). */
    forUser: (userId: string, roleIds: string[] | undefined) => Promise<string | null>;
    forGroup: (groupId: string, roleIds: string[] | undefined) => Promise<string | null>;
}

export default function useSaveExtraRoles(orgId: string, t: TranslateFn): SaveExtraRoles {
    const writes = useOrgRoleWrites(orgId || null);
    const run = async (changed: string[] | undefined, id: string, write: (roleIds: string[]) => Promise<unknown>) => {
        if (!id || !changed) return null;
        try {
            await write(changed);
            return null;
        } catch (err) {
            return roleRefusalText(err, t);
        }
    };
    return {
        forUser: (userId, roleIds) => run(roleIds, userId, (ids) => writes.setUserRoles.mutateAsync({ userId, roleIds: ids })),
        forGroup: (groupId, roleIds) => run(roleIds, orgId ? groupId : '', (ids) => writes.setGroupRoles.mutateAsync({ groupId, roleIds: ids })),
    };
}
