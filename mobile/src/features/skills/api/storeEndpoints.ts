/**
 * The Skill store's calls, the same routes the web's store uses:
 *
 *   GET  /api/skills/store-stats   { stats: { [skillId]: { uses, lastUsedByMeAt } } }
 *   POST /api/skills/:id/copy      your private copy of a skill you can see (manage_skills)
 *   GET  /agents                   your own agents (owner_id is you)
 *   GET  /agents/:id?draft=1  +  PUT /agents/:id   attach: the agent editor's own save,
 *                                  with the `rev` it was read at as baseVersion (409 when stale)
 *
 * Attaching invents no right and no endpoint. None of the writes retry.
 */

import { api } from '@/core/api/client';
import { field, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { SkillStoreStats } from '../model/store';

const NO_RETRY = { retry: false } as const;

const readStats = (raw: unknown): SkillStoreStats => {
    const map = pick(raw, 'stats');
    const out: SkillStoreStats = {};
    if (!map || typeof map !== 'object') return out;
    for (const [id, value] of Object.entries(map as Record<string, unknown>)) {
        const v = (value ?? {}) as { uses?: unknown; lastUsedByMeAt?: unknown };
        out[id] = {
            uses: typeof v.uses === 'number' ? v.uses : 0,
            lastUsedByMeAt: typeof v.lastUsedByMeAt === 'string' ? v.lastUsedByMeAt : null,
        };
    }
    return out;
};

export async function getSkillStoreStats(signal?: AbortSignal): Promise<SkillStoreStats> {
    return readStats(await api.get<unknown>('/api/skills/store-stats', { signal }));
}

const readCopy = shapeOf({ id: field.str(''), name: field.optStr });

/** The copy made for you; the original is not touched. */
export async function copySkill(id: string, name?: string): Promise<{ id: string; name?: string }> {
    return readCopy(await api.post<unknown>(`/api/skills/${encodeURIComponent(id)}/copy`, name ? { name } : {}, NO_RETRY));
}

export interface StoreAgent {
    id: string;
    name: string;
}

const readAgentRows = shapeListOf({ id: field.str(''), name: field.str(''), owner_id: field.str('') });

/** Your own agents: `GET /agents` also answers the system agents, which are left out. */
export async function listOwnAgents(userId: string, signal?: AbortSignal): Promise<StoreAgent[]> {
    const rows = readAgentRows(await api.get<unknown>('/agents', { signal }));
    return rows.filter((a) => a.id && a.owner_id === userId).map((a) => ({ id: a.id, name: a.name || a.id }));
}

export type AttachResult = 'attached' | 'already' | 'not_editable';

const readDraft = shapeOf({
    can_edit: field.optBool,
    rev: field.optNum,
    published_version: field.optNum,
    config: field.optRecord<Record<string, unknown>>,
});

/**
 * Attach `skillId` to the agent's draft. `published` says the agent has a
 * published version: its users get the skill once the agent is published again.
 */
export async function attachSkillToAgent(agentId: string, skillId: string): Promise<{ result: AttachResult; published: boolean }> {
    const path = `/agents/${encodeURIComponent(agentId)}`;
    const agent = readDraft(await api.get<unknown>(path, { query: { draft: '1' } }));
    const published = Number(agent.published_version) > 0;
    if (!agent.can_edit) return { result: 'not_editable', published };
    const config = agent.config ?? {};
    const ids = Array.isArray(config.attachedSkillIds) ? config.attachedSkillIds.filter((x): x is string => typeof x === 'string') : [];
    if (ids.includes(skillId)) return { result: 'already', published };
    await api.put(path, {
        config: { ...config, attachedSkillIds: [...ids, skillId] },
        baseVersion: Number.isInteger(agent.rev) ? agent.rev : null,
    }, NO_RETRY);
    return { result: 'attached', published };
}
