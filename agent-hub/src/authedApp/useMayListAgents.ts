import { buildsAgents } from '@/utils/agentRights';
import { useOptionalSession } from './SessionContext';

/**
 * Whether the signed-in person may read the agent list the builder uses
 * (GET /agents/all): the server answers it only to those who may build agents,
 * so a member never asks. Outside the app shell (a test, an embed) nothing says
 * otherwise and the read goes ahead.
 */
export function useMayListAgents(): boolean {
    const session = useOptionalSession();
    if (!session) return true;
    const permissions = session.user?.permissions ?? [];
    return buildsAgents((perm) => permissions.includes('all') || permissions.includes(perm));
}
