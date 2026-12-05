/**
 * The glue between the editor's draft and the refine merge — the parts of the
 * web's createHandleRefine (builderSplit/refineActions.js) that are not
 * network calls. Pure; unit-tested in refineApply.test.ts.
 */

import type { AgentDetail, AgentDraft } from './draft';
import { draftOf } from './draft';
import { buildRefineContext, type MergedAgent, type RefinedPlan, type RefineState } from './refineMerge';

/** The agent as the merge reads it: the saved concept plus its persona column. */
export function refineStateOf(agent: AgentDetail): { draft: AgentDraft; state: RefineState } {
    const draft = draftOf(agent);
    return {
        draft,
        state: {
            name: draft.name,
            description: draft.description,
            systemPrompt: draft.systemPrompt,
            avatar: draft.avatar,
            model: draft.model,
            config: draft.config,
            // Absent is "not read": the merge then leaves the column alone.
            persona: agent.persona ?? undefined,
        },
    };
}

const wizardCapabilities = (draft: AgentDraft): unknown => {
    const wizard = draft.config.wizard;
    return wizard && typeof wizard === 'object' ? (wizard as { capabilities?: unknown }).capabilities : undefined;
};

/** The { plan, current } the server is asked to refine, with skills named where known. */
export function refineContextOf(agent: AgentDetail, skillNames: ReadonlyMap<string, string>) {
    const { draft, state } = refineStateOf(agent);
    return buildRefineContext({
        name: draft.name,
        description: draft.description,
        avatar: draft.avatar,
        systemPrompt: draft.systemPrompt,
        capabilities: wizardCapabilities(draft),
        model: draft.model,
        enabledIntegrations: draft.config.enabledIntegrations ?? [],
        attachedSkills: (draft.config.attachedSkillIds ?? []).map((id) => ({ id, name: skillNames.get(id) ?? '' })),
        knowledge_base_ids: draft.config.knowledge_base_ids ?? [],
        persona: state.persona,
    });
}

/** A skill the plan invents, as POST /api/skills/from-plan takes it. */
export interface PlannedSkill {
    id: null;
    name: string;
    description: string;
    instructions: string;
    activation: 'static' | 'dynamic';
    draft: Record<string, unknown> | null;
}

/**
 * The plan's skills split like the web's splitPlannedSkills: one that exists
 * (by id the person can see, or by name) is attached; one that does not is a
 * proposal to create. An id the person cannot see is neither.
 */
export function splitPlannedSkills(
    skills: RefinedPlan['skills'],
    existing: readonly { id: string; name?: string | null }[],
): { attachIds: string[]; proposals: PlannedSkill[] } {
    const attachIds: string[] = [];
    const proposals: PlannedSkill[] = [];
    const ids = new Set(existing.map((s) => s.id));
    const byName = new Map(existing.map((s) => [String(s.name ?? '').toLowerCase().trim(), s.id] as const));
    for (const skill of skills ?? []) {
        const name = skill.name.trim();
        if (!name) continue;
        if (skill.id) {
            if (ids.has(skill.id)) attachIds.push(skill.id);
            continue;
        }
        const sameName = byName.get(name.toLowerCase());
        if (sameName) attachIds.push(sameName);
        else if (!proposals.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
            proposals.push({
                id: null,
                name,
                description: skill.description ?? '',
                instructions: skill.instructions ?? '',
                activation: skill.activation === 'dynamic' ? 'dynamic' : 'static',
                draft: skill.draft ?? null,
            });
        }
    }
    return { attachIds, proposals };
}

/** The skills after a refine: the current ones plus the existing and the created ones. Union, never subtract. */
export function resolvedSkillIds(current: readonly string[] | undefined, attachIds: readonly string[], createdIds: readonly string[]): string[] {
    return [...new Set([...(current ?? []), ...attachIds, ...createdIds])];
}

/** The merged snapshot as a draft the save sends. */
export function draftFromMerged(base: AgentDraft, merged: MergedAgent): AgentDraft {
    return {
        ...base,
        name: merged.name,
        description: merged.description,
        systemPrompt: merged.systemPrompt,
        avatar: merged.avatar,
        model: merged.model ?? '',
        config: merged.config,
    };
}
