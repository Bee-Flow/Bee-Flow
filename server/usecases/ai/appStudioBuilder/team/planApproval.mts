/**
 * A team plan that waits for the person's start.
 *
 * Where the person approves a plan first (their work mode asks and plans first, or the
 * installation makes every plan wait: appStudio/teamBuildPolicy.mts teamPlanWaits) the coordinator's
 * plan is not run in the request that made it. That request ends: nothing was written to the
 * app, no model call and no stream stay open, and the app's lease is given back. The plan is
 * kept in the person's saved builder session (`teamPlan`), and the start is a request of its own
 * that names the plan by its id. The server runs the plan it kept, never one a client sends.
 *
 *   keptPlan(raw)         the waiting plan of a saved session, or null when there is none
 *   planBasis(def, model) what the plan was made on: the app's screens and its tables. A start
 *                         on an app whose basis changed since is refused: the plan names screens
 *                         and fields that may be gone
 *   waitingPlanNote(plan) what the coordinator reads when the person asks to change a waiting plan
 *   startNote(plan)       what the coordinator reads when the approved plan starts
 *
 * Pure: no database, no I/O.
 */

import { agentTierKey } from '../../../../appStudio/teamBuildPolicy.mts';
import type { AgentTier } from '../../../../appStudio/teamBuildPolicy.mts';
import { partHash } from '../../../../appStudio/definitionParts.mts';
import type { PlannedAgent, TeamPlan } from './teamPlan.mts';
import { TEAM_NOTE_PREFIX } from './teamNotes.mts';

type Obj = Record<string, unknown>;

/** A plan as the saved session keeps it until the person starts it. */
export interface KeptTeamPlan {
    planId: string;
    plan: TeamPlan;
    /** What the person asked for: the request of the plan, and each change they asked of it. */
    request: string;
    /** How many times the person had this plan changed. */
    replans: number;
    /** The app the plan was made on (planBasis). */
    basis: string;
    createdAt: string;
}

const KINDS: readonly string[] = ['data', 'code', 'build', 'tests'];
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

function keptAgent(raw: Obj): PlannedAgent | null {
    const kind = text(raw.kind);
    if (!text(raw.id) || !KINDS.includes(kind)) return null;
    return {
        id: text(raw.id), kind: kind as PlannedAgent['kind'], title: text(raw.title) || text(raw.id), brief: text(raw.brief),
        // A screen the run makes gets its id at the start: one kept from before would name nothing.
        screens: list(raw.screens).filter((s) => text(s.name)).map((s) => ({
            name: text(s.name), purpose: text(s.purpose), ...(text(s.existingId) ? { existingId: text(s.existingId), id: text(s.existingId) } : {}),
        })),
        after: Array.isArray(raw.after) ? raw.after.filter((id): id is string => typeof id === 'string') : [],
        ...(text(raw.worker) ? { worker: text(raw.worker) } : {}),
        ...(raw.usesCode === true ? { usesCode: true } : {}),
        ...(agentTierKey(raw.tier) ? { tier: agentTierKey(raw.tier) as AgentTier } : {}),
    };
}

/** The waiting plan of a saved session; null when there is none or it is not a plan this server wrote. */
export function keptPlan(raw: unknown): KeptTeamPlan | null {
    if (!isObj(raw) || !text(raw.planId) || !isObj(raw.plan)) return null;
    const agents = list(raw.plan.agents).map(keptAgent).filter((a): a is PlannedAgent => a !== null);
    if (!agents.length) return null;
    return {
        planId: text(raw.planId),
        plan: {
            summary: text(raw.plan.summary), contract: text(raw.plan.contract), agents,
            leftOut: Array.isArray(raw.plan.leftOut) ? raw.plan.leftOut.filter((k): k is string => typeof k === 'string') : [],
        },
        request: text(raw.request),
        replans: typeof raw.replans === 'number' && raw.replans > 0 ? Math.floor(raw.replans) : 0,
        basis: text(raw.basis),
        createdAt: text(raw.createdAt),
    };
}

/**
 * What a plan is made on: the screens of the app (which there are, and their names) and its
 * tables with their fields. A change of a label or of what is on a screen leaves it as it is; a
 * screen or a field that was added, removed or renamed changes it.
 */
export function planBasis(definition: unknown, dataModel: unknown): string {
    const screens = list(isObj(definition) ? definition.screens : null).map((s) => [text(s.id), text(s.name)]);
    const tables = list(isObj(dataModel) ? dataModel.tables : null).map((t) => [text(t.id), text(t.key), list(t.fields).map((f) => text(f.key))]);
    return partHash({ screens, tables });
}

function planLines(plan: TeamPlan): string[] {
    return plan.agents.map((a) => {
        const screens = a.screens.map((s) => `"${s.name}"`).join(', ');
        return `- [${a.kind}] ${a.title}${screens ? ` (screens ${screens})` : ''}: ${a.brief}`;
    });
}

/** What the coordinator reads while a plan of this person waits for their start. */
export function waitingPlanNote(kept: KeptTeamPlan, { replansLeft }: { replansLeft: number | null }): string {
    return [
        TEAM_NOTE_PREFIX,
        'A PLAN OF THIS RUN WAITS FOR THE PERSON\'S START. Nothing of it is built yet. This is the plan:',
        kept.plan.summary,
        ...planLines(kept.plan),
        ...(kept.plan.contract ? ['Its contract:', kept.plan.contract] : []),
        replansLeft === 0
            ? 'The person had this plan changed as often as this installation allows. Do not plan again: say in one sentence that they can start the plan as it is.'
            : 'When the person asks to change it, call app_plan_team again with the WHOLE plan as it should be now (it replaces the waiting one). When they ask something else, answer; the plan keeps waiting.',
    ].join('\n');
}

/** What the coordinator reads when the plan the person approved starts. */
export function startNote(kept: KeptTeamPlan): string {
    return [
        TEAM_NOTE_PREFIX,
        'You are the COORDINATOR of a run in which several agents build this app at the same time. The person approved your plan, and it starts now:',
        kept.plan.summary,
        ...planLines(kept.plan),
        'The screens of the plan exist now, empty (the draft state lists them with their ids), and every part has its agent. Set what belongs to the whole app: its name and icon, its look and its navigation. Do NOT fill the screens of the plan and do not plan again: the agents build their parts at the same time, once you stop.',
        'Do not call app_finalize and do not ask to publish: the run checks the whole app at the end and saves it.',
        'End with one sentence for the person, in the language they write in: that the agents have started. Never mention tools or ids.',
    ].join('\n');
}
