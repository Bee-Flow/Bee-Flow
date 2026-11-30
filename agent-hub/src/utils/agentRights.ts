/**
 * Who may open the agent builder: `create_agents` (make agents and change their
 * own) or `manage_agents` (every agent of the organisation). The server takes
 * the same two (server/usecases/agents/agentBuildRights.mts) and decides per
 * agent with `can_edit`; this only says whether the builder is worth showing.
 */
const AGENT_BUILD_PERMISSIONS = ['create_agents', 'manage_agents'] as const;

/** True when `hasPermission` grants either agent right. */
export function buildsAgents(hasPermission: (perm: string) => boolean): boolean {
    return AGENT_BUILD_PERMISSIONS.some((perm) => hasPermission(perm));
}
