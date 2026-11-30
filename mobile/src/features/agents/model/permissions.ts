/**
 * Who may change an agent — the web's gating, fail-closed.
 *
 * Editing needs BOTH halves the server checks on PUT /agents/:id:
 *   - an agent right on the route: `create_agents` (their own agents) or
 *     `manage_agents` (every agent of the organisation), and
 *   - `canModifyAgent`, which the server hands back per agent as `can_edit`
 *     (owner, super admin, or manage_agents in the agent's own org — and a
 *     colleague's unpublished draft only for an organisation or agent admin).
 * An owner without either right gets `can_edit: true` and still a 403 on
 * save, so the right is asked here too (`buildsAgents`, through
 * hooks/useBuildsAgents). `=== true`, never `!== false`: an unknown verdict
 * must not paint an Edit button that ends in a refusal.
 *
 * Creating takes either right alone (POST /agents; the web's AgentStudio shows
 * "New agent" on the same condition).
 */

import type { Agent } from './types';

/** Either agent right: create_agents or manage_agents. */
export function buildsAgents(rights: { create: boolean; manage: boolean }): boolean {
    return rights.create || rights.manage;
}

export function canEditAgent(agent: Pick<Agent, 'can_edit' | 'owner_id'>, manageAgents: boolean): boolean {
    if (agent.owner_id === 'system' || agent.owner_id === 'swarm') return false;
    return manageAgents && agent.can_edit === true;
}

export function canCreateAgents(manageAgents: boolean): boolean {
    return manageAgents;
}
