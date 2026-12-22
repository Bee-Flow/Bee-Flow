/**
 * Building one app with several AI agents at once, under a coordinator
 * (usecases/ai/appStudioBuilder/team/): the switch that turns it on, and its limits.
 *
 *   STUDIO_APP_TEAM_BUILD_ENABLED    env, per installation; default ON (0 turns it off)
 *   "app_team_build"                 the organisation's setting; false turns it off there
 *
 * Available means the builder may offer Team as an explicit work choice. It does not change the
 * assistant's ordinary turn: that remains one assistant unless the person chooses Team. Off means
 * the team route answers 404 and Team is not offered.
 *
 * The limits are read on every run, so an operator's change takes effect at the next run. Each
 * is a ceiling with a generous default; 0 means no limit:
 *
 *   STUDIO_APP_TEAM_PARALLEL         agents that work at the same moment           (4)
 *   STUDIO_APP_TEAM_MAX_AGENTS       agents one run may hand a part to             (8)
 *   STUDIO_APP_TEAM_FIX_ROUNDS       rounds in which failed checks go back to the
 *                                    agent that owns the failing part              (2)
 *   STUDIO_APP_TEAM_MAX_TOKENS       tokens (read and written) of one run     (3000000)
 *   STUDIO_APP_TEAM_MAX_COST_CENTS   cost of one run in cents of the currency the
 *                                    model is priced in                            (0)
 *   STUDIO_APP_TEAM_RUNS_PER_MINUTE  runs one person may start in a minute (read by
 *                                    the route, routes/ai/appStudioBuilder/teamStream.mts) (6)
 *   STUDIO_APP_TEAM_REPLANS          times the person may have a waiting plan changed
 *                                    before they start it                          (3)
 *
 * Two more settings say HOW a run works:
 *
 *   STUDIO_APP_TEAM_ALWAYS_APPROVE   whether the coordinator's plan waits for the person's start
 *                                    follows the work mode the person chose: "Describe it" and
 *                                    "Ask, plan, then build" wait, "Change it right away" starts
 *                                    at once. 1 makes every plan wait, whatever the mode: an
 *                                    installation that wants a person's OK before several agents
 *                                    spend tokens. Off by default.
 *   STUDIO_APP_TEAM_AGENT_TIER       unset (the default): the coordinator picks the tier of each
 *                                    agent in its plan (fast, thinking or deep thinking). A tier
 *                                    name forces every agent onto that tier; "same": the agents use
 *                                    the person's tier. The coordinator keeps the person's tier.
 */

import { defineSwitch, envSwitchOn } from './featureSwitch.mts';
import { envInt } from '../utils/envNumber.mts';

export const teamBuildSwitch = defineSwitch({
    name: 'app_team_build',
    env: 'STUDIO_APP_TEAM_BUILD_ENABLED',
    defaultOn: true,
    label: 'Building an app with several AI agents',
});

/** The work modes a team run takes: the single assistant's own, without "Just advise" (which builds nothing). */
export const TEAM_WORK_MODES = ['describe', 'plan', 'build'] as const;
export type TeamWorkMode = (typeof TEAM_WORK_MODES)[number];

/** The installation's floor: every plan waits for the person's start, whatever work mode they chose. */
export function teamAlwaysApprove(): boolean {
    return envSwitchOn('STUDIO_APP_TEAM_ALWAYS_APPROVE', false);
}

/**
 * Whether the coordinator's plan waits for the person's start. The work mode decides, as it does
 * for the single assistant: the modes that ask and plan first wait for an OK, "Change it right
 * away" does not. A request without a mode waits.
 */
export function teamPlanWaits(workMode: TeamWorkMode | undefined): boolean {
    return teamAlwaysApprove() || workMode !== 'build';
}

/**
 * The tiers the coordinator picks from for an agent, by their key in the tier mapping (the chat's
 * model picker resolves the same keys): fast, thinking, and `pro`, which the mapping labels
 * "Deep Thinking". Weakest first.
 */
export const AGENT_TIERS = ['fast', 'thinking', 'pro'] as const;
export type AgentTier = (typeof AGENT_TIERS)[number];

/** Other names a plan may use for a tier: `deep_thinking` is the deep thinking tier's key in places. */
const AGENT_TIER_ALIASES: Readonly<Record<string, AgentTier>> = Object.freeze({ deep_thinking: 'pro', 'deep thinking': 'pro', deepthinking: 'pro' });

/** A tier the coordinator may pick, by its key; null for anything else. */
export function agentTierKey(value: unknown): AgentTier | null {
    if (typeof value !== 'string') return null;
    const key = value.trim().toLowerCase();
    return (AGENT_TIERS as readonly string[]).includes(key) ? key as AgentTier : AGENT_TIER_ALIASES[key] ?? null;
}

/**
 * Who decides the model tier of the agents of a run:
 *   plan     the coordinator, per agent in its plan (STUDIO_APP_TEAM_AGENT_TIER unset or empty)
 *   person   every agent works on the tier of the person who started the run ("same")
 *   tier     every agent works on the tier the operator names, by its key in the tier mapping
 */
export type AgentTierRule = { kind: 'plan' } | { kind: 'person' } | { kind: 'tier'; tier: string };

export function teamAgentTierRule(env: Record<string, string | undefined> = process.env): AgentTierRule {
    const tier = (env.STUDIO_APP_TEAM_AGENT_TIER ?? '').trim();
    if (tier === '') return { kind: 'plan' };
    if (tier.toLowerCase() === 'same') return { kind: 'person' };
    return { kind: 'tier', tier: tier.slice(0, 80) };
}

export interface TeamLimits {
    /** Agents that work at the same moment; 0 = no limit. */
    parallel: number;
    /** Agents one run may hand a part to (the coordinator not counted); 0 = no limit. */
    maxAgents: number;
    /** Rounds in which failed checks go back to the owning agent; 0 = no limit. */
    fixRounds: number;
    /** Tokens of one run, read and written; 0 = no limit. */
    maxTokens: number;
    /** Cost of one run in cents; 0 = no limit. */
    maxCostCents: number;
    /** Times a waiting plan may be changed before it is started; 0 = no limit. */
    replans: number;
}

/** The limits of a run that starts now. */
export function teamLimits(): TeamLimits {
    return {
        parallel: envInt('STUDIO_APP_TEAM_PARALLEL', 4, { min: 0 }),
        maxAgents: envInt('STUDIO_APP_TEAM_MAX_AGENTS', 8, { min: 0 }),
        fixRounds: envInt('STUDIO_APP_TEAM_FIX_ROUNDS', 2, { min: 0 }),
        maxTokens: envInt('STUDIO_APP_TEAM_MAX_TOKENS', 3_000_000, { min: 0 }),
        maxCostCents: envInt('STUDIO_APP_TEAM_MAX_COST_CENTS', 0, { min: 0 }),
        replans: envInt('STUDIO_APP_TEAM_REPLANS', 3, { min: 0 }),
    };
}

/** Whether a team run may start for an app of this organisation. */
export async function teamBuildOn(orgId?: string | null): Promise<boolean> {
    return teamBuildSwitch.isOn(orgId);
}

/**
 * Whether a team may build THIS app for THIS person: the one rule for offering it (the saved
 * session's answer) and for starting a run (the route). The organisation that decides is the
 * app's own; an app without one follows the organisation of the person who asks.
 */
export async function teamBuildOnFor(appOrgId?: string | null, personOrgId?: string | null): Promise<boolean> {
    return teamBuildSwitch.isOn(appOrgId || personOrgId || null);
}
