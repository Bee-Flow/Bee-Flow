import { useHasPermission } from '@/core/access';

import { buildsAgents } from '../model/permissions';

/** Does the signed-in person hold an agent right (create_agents or manage_agents)? */
export function useBuildsAgents(): boolean {
    const create = useHasPermission('create_agents');
    const manage = useHasPermission('manage_agents');
    return buildsAgents({ create, manage });
}
