/**
 * May this person hand a Cowork item to this agent?
 *
 * The same audience as a chat turn (auth/agentAccess.mts `canChatAgent`): the
 * owner always (a draft included, as before), otherwise a published agent in
 * the person's organisation and, when it names shared groups, one of them. A
 * Cowork run is a chat turn the person did not type: it runs with that
 * person's own credentials (automationAuth.buildUserAuth on the item's user),
 * never the owner's, so it can reach nothing the chat could not.
 *
 * Asked twice: when the item is created or changed (routes/cowork.js) and again
 * at every run (agentScheduleRun.js), so an agent that is unpublished, moved or
 * taken out of the person's groups stops running on the next tick.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type AgentRow = { id: string; owner_id?: string | null; [key: string]: unknown };
type ChatRule = { canChatAgent: (agent: AgentRow, userId: string, req: { session: { user: { id: string } } }) => Promise<boolean> };

function defaultRule(): ChatRule {
    return (nodeRequire('../agentRuntime/agentAccess.js') as { defaultAgentAccess: () => ChatRule }).defaultAgentAccess();
}

export async function canRunCoworkAgent(agent: AgentRow | null | undefined, userId: string, rule: ChatRule = defaultRule()): Promise<boolean> {
    if (!agent || !userId) return false;
    if (agent.owner_id === userId) return true;
    // No request at run time: the rule reads organisation and groups fresh from
    // the user row, which is what a session-less request resolves to.
    return rule.canChatAgent(agent, userId, { session: { user: { id: userId } } }).catch(() => false);
}

/** At most this many agents are offered to the composer: the prompt names each one. */
const MAX_COMPOSE_AGENTS = 50;
const SYSTEM_OWNERS = ['system', 'swarm'];

type ListedAgent = AgentRow & { name?: string | null; description?: string | null; config?: unknown };

/** The agent's description: its own column, else the one in its config. */
function descriptionOf(agent: ListedAgent): string | null {
    if (agent.description) return agent.description;
    const fromConfig = agent.config && typeof agent.config === 'object' ? (agent.config as { description?: unknown }).description : null;
    return typeof fromConfig === 'string' && fromConfig ? fromConfig : null;
}
export interface ComposeAgentDeps {
    /** The person's own agents (stores/agentStore getAgents). */
    getAgents: (userId: string) => Promise<ListedAgent[] | null | undefined>;
    /** The agents published to the person's organisation and groups. */
    getPublished: () => Promise<ListedAgent[] | null | undefined>;
    canRun: (agent: ListedAgent, userId: string) => Promise<boolean>;
}

/**
 * The agents the composer may pick for a new item: every one this person may run (their own, and the ones shared
 * with them), by the same rule the create call checks, so a pick never ends in a refusal. Never a system agent. A
 * failing lookup of the shared ones still offers the own ones.
 */
export async function coworkAgentsFor(userId: string, deps: ComposeAgentDeps): Promise<Array<{ id: string; name: string; description: string | null }>> {
    const own = (await deps.getAgents(userId)) || [];
    const published = (await deps.getPublished().catch(() => null)) || [];
    const byId = new Map<string, ListedAgent>();
    for (const agent of [...own, ...published]) {
        if (agent?.id && !SYSTEM_OWNERS.includes(agent.owner_id ?? '') && !byId.has(agent.id)) byId.set(agent.id, agent);
    }
    const offered: Array<{ id: string; name: string; description: string | null }> = [];
    for (const agent of byId.values()) {
        if (offered.length >= MAX_COMPOSE_AGENTS) break;
        if (!(await deps.canRun(agent, userId).catch(() => false))) continue;
        offered.push({ id: agent.id, name: agent.name || agent.id, description: descriptionOf(agent) });
    }
    return offered;
}
