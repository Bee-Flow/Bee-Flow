/**
 * The plan of a team run, from the coordinator's call to the moment every agent has its parts
 * (the run is ./teamRun.mts, the plan itself ./teamPlan.mts):
 *
 *   acceptPlan   the coordinator's `app_plan_team` call, checked against the app and the limits.
 *                Where the person approves a plan first (./planApproval.mts) it is listed in the
 *                chat and waits: nothing is built in this request. Otherwise its screens are made
 *                (empty) in the coordinator's draft and the run goes on.
 *   coordinatorNotes   what the coordinator's turn is told: how to plan, the plan that waits, or
 *                the approved plan that starts
 *   beginApprovedPlan  the start of a plan the person approved: it is the run's plan as it was kept
 *   listPlan     the agents of a plan as rows in the chat
 *   makeScreens  the new screens of a plan, made in the coordinator's draft
 *   handOver     once the coordinator's own work is saved: every agent gets its parts, and from
 *                there on a part has one writer
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { COORDINATOR, CODE_CLAIM, MODEL_CLAIM, TESTS_CLAIM } from './ownership.mts';
import type { Claim } from './ownership.mts';
import { ACTION_PREFIX, SCREEN_PREFIX } from '../../../../appStudio/definitionParts.mts';
import { readTeamPlan } from './teamPlan.mts';
import type { PlannedAgent, TeamPlan } from './teamPlan.mts';
import type { AgentDraft } from './agentGate.mts';
import { coordinatorNote, TEAM_NOTE_PREFIX } from './teamNotes.mts';
import { ASK_QUESTIONS_TOOL, questionStatusNote } from '../workMode.mts';
import { PLAN_TOOL_NAME } from './teamPlan.mts';
import { startNote, waitingPlanNote } from './planApproval.mts';
import type { TeamRunInput } from './runTypes.mts';
import { msg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';
import type { TeamRun } from './teamRun.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

const WAITING_HINT = 'The plan is recorded and waits for the person: they start it, or ask you to change it. Nothing is built yet, and no tool runs any more in this turn. End it now with one or two sentences for the person about the plan.';
const STARTED_HINT = 'The plan is recorded and its screens exist, empty. Now set what belongs to the whole app: its name and icon, its look, its navigation. Do NOT fill these screens: their agents start when you stop. Then end with one or two sentences for the person.';

/**
 * The agents of a plan as the chat lists them: one row per agent. An agent that does several
 * pieces of work (the ceiling on agents left them no agent of their own) is one row, with every
 * screen it builds and everything outside itself it waits for.
 */
function planRows(run: TeamRun, plan: TeamPlan): Array<{ id: string; kind: PlannedAgent['kind']; title: string; screens: string[]; after: string[]; tier: string | null }> {
    const rowOf = new Map(plan.agents.map((a) => [a.id, a.worker ?? a.id]));
    return plan.agents.filter((a) => rowOf.get(a.id) === a.id).map((first) => {
        const work = plan.agents.filter((a) => rowOf.get(a.id) === first.id);
        const after = work.flatMap((a) => a.after).map((id) => rowOf.get(id) ?? id).filter((id) => id !== first.id);
        return { id: first.id, kind: first.kind, title: first.title, screens: work.flatMap((a) => a.screens.map((s) => s.name)), after: [...new Set(after)], tier: run.plannedTier(first) };
    });
}

/** The plan as the run's own, its agents as rows in the chat. `awaiting`: the id it waits under for the person's start. */
export function listPlan(run: TeamRun, plan: TeamPlan, awaiting: string | null): void {
    run.plan = plan;
    for (const leftOut of plan.leftOut) run.left.push({ key: leftOut });
    const agents = planRows(run, plan);
    for (const a of agents) run.addRow(a.id, a.kind, a.title, { screens: a.screens, after: a.after, tier: a.tier });
    run.input.send('team_plan', { summary: plan.summary, awaiting: awaiting !== null, planId: awaiting, agents });
    for (const row of run.rows.values()) if (row.id !== COORDINATOR) run.emit(row);
}

/** The plan waits for the person's start: a change of a waiting plan counts against the limit of changes. */
function holdPlan(run: TeamRun, plan: TeamPlan): Obj {
    const waiting = run.input.waitingPlan ?? null;
    const limit = run.input.limits.replans;
    if (waiting && limit > 0 && waiting.replans >= limit) {
        return {
            error: `The person had this plan changed ${waiting.replans} times, the most this installation allows. The plan that waits stays as it is.`,
            code: 'replan_limit',
            _fixHint: 'Do not plan again. Say in one sentence that the plan can be started as it is.',
        };
    }
    run.awaiting = { planId: `tplan_${randomUUID()}`, replans: waiting ? waiting.replans + 1 : 0 };
    listPlan(run, plan, run.awaiting.planId);
    return { ok: true, planned: true, awaitingApproval: true, _hints: [WAITING_HINT] };
}

/** The coordinator's plan call. */
export async function acceptPlan(run: TeamRun, args: unknown, draft: AgentDraft): Promise<Obj> {
    if (run.plan) return { error: 'The plan of this run is already recorded. Do not plan again: set the app\'s name, look and navigation, then end with one or two sentences for the person.' };
    const screens = Array.isArray(draft.def.screens) ? draft.def.screens.filter(isObj) : [];
    const codeOn = run.input.deps.codeOn ?? ((orgId: string | null) => (nodeRequire('../../../../appStudio/codePolicy.mts') as { codeComponentsSwitch: { isOn: (o?: string | null) => Promise<boolean> } }).codeComponentsSwitch.isOn(orgId));
    const read = readTeamPlan(args, {
        screenIds: screens.map((s) => String(s.id)), maxAgents: run.input.limits.maxAgents,
        builderRun: run.input.role === 'builder', codeOn: await codeOn(run.input.orgId),
    });
    if ('errors' in read) return { error: `The plan was not accepted: ${read.errors.join(' ')}`, _fixHint: 'Send app_plan_team again with these points fixed.' };
    if (run.input.approval) return holdPlan(run, read.plan);
    const before = draft.def;
    const made = await makeScreens(run, read.plan, draft);
    if (made) {
        draft.def = before;
        return { error: `The plan was not accepted: ${made}`, _fixHint: 'Change the screens of the plan and send app_plan_team again.' };
    }
    await run.input.deps.beforePlan?.(before);
    listPlan(run, read.plan, null);
    return {
        ok: true, planned: true,
        parts: read.plan.agents.map((a) => ({ title: a.title, screens: a.screens.map((s) => ({ name: s.name, id: s.id })) })),
        _hints: [STARTED_HINT],
    };
}

/** The notes of the coordinator's turn: the approved plan that starts, or how to plan (with the plan that waits, if one does). */
/**
 * The question card of a coordinator that asks before it plans: the tool and the state its handler
 * in the build loop reads (../workMode.mts). Nothing when this request asks nothing: no such mode,
 * the one round of questions is spent, a plan already waits, or an approved plan starts.
 */
export function questionCard(input: TeamRunInput): { questions?: { tool: unknown; state: Record<string, unknown> } } {
    const ask = input.ask;
    if (!ask || ask.closed || input.startPlan || input.waitingPlan) return {};
    return { questions: { tool: ASK_QUESTIONS_TOOL, state: { mode: ask.mode, approved: false, closed: false, fresh: true, toolset: 'full' } } };
}

/** What became of the questions the coordinator asked last turn: the person answered the card, or wrote something else. */
function askedNote(input: TeamRunInput): string | null {
    const ask = input.ask;
    if (!ask || input.startPlan) return null;
    // The single assistant's note names its own plan tool: the coordinator's is the team plan.
    const status = questionStatusNote({ prior: ask.prior, answeredText: input.request, mode: ask.mode, approved: false }).replaceAll('app_propose_plan', PLAN_TOOL_NAME);
    return status ? `${TEAM_NOTE_PREFIX}\n${status}` : null;
}

export function coordinatorNotes(input: TeamRunInput): string[] {
    if (input.startPlan) return [startNote(input.startPlan)];
    const asks = 'questions' in questionCard(input) ? (input.ask as NonNullable<TeamRunInput['ask']>).mode : null;
    const notes = [coordinatorNote({ maxAgents: input.limits.maxAgents, builderRun: input.role === 'builder', approval: !!input.approval, asks, everyday: input.ask?.mode === 'describe' })];
    const asked = askedNote(input);
    if (asked) notes.push(asked);
    const waiting = input.approval ? input.waitingPlan : null;
    if (waiting) notes.push(waitingPlanNote(waiting, { replansLeft: input.limits.replans > 0 ? Math.max(0, input.limits.replans - waiting.replans) : null }));
    return notes;
}

/** The approved plan becomes the run's own: its screens are made in the coordinator's draft before its first round. */
export async function beginApprovedPlan(run: TeamRun, draft: AgentDraft): Promise<Msg | null> {
    const kept = run.input.startPlan;
    if (!kept) return null;
    const before = draft.def;
    listPlan(run, structuredClone(kept.plan), null);
    const failed = await makeScreens(run, run.plan as TeamPlan, draft);
    if (failed) {
        // The person reads a sentence by key; why exactly (the builder's own English sentence) is for the log.
        (nodeRequire('../../../../telemetry/log') as { info: (...a: unknown[]) => void }).info(`[AppStudioTeam] an approved plan no longer fits its app: ${failed}`);
        return msg('why_plan_outgrown');
    }
    await run.input.deps.beforePlan?.(before);
    return null;
}

/** Make every new screen of the plan in the coordinator's draft; answers why it stopped, or null. */
export async function makeScreens(run: TeamRun, plan: TeamPlan, draft: AgentDraft): Promise<string | null> {
    for (const screen of plan.agents.flatMap((a) => a.screens)) {
        if (screen.id) continue;
        const out = await run.apply('app_add_screen', { name: screen.name, ...(screen.purpose ? { description: screen.purpose } : {}) }, draft);
        if (!isObj(out) || typeof out.error === 'string' || typeof out.screenId !== 'string') return isObj(out) && typeof out.error === 'string' ? out.error : `the screen "${screen.name}" could not be made`;
        screen.id = out.screenId;
    }
    return null;
}

/** Hand every agent of the plan its parts: from here on a part has one writer. */
export function handOver(run: TeamRun, definition: Obj): void {
    const plan = run.plan as TeamPlan;
    for (const agent of plan.agents) run.ownership.assign(agent.id, `the agent "${agent.title}"`, claimsFor(agent, definition));
}

/** The claims of a planned agent: its kind's own, or its screens with the actions only they use. */
function claimsFor(agent: PlannedAgent, definition: Obj): Claim[] {
    if (agent.kind === 'data') return [MODEL_CLAIM];
    if (agent.kind === 'code') return [CODE_CLAIM];
    if (agent.kind === 'tests') return [TESTS_CLAIM];
    const mine = new Set(agent.screens.map((s) => String(s.id)));
    const screens = Array.isArray(definition.screens) ? definition.screens.filter(isObj) : [];
    const text = new Map(screens.map((s) => [String(s.id), JSON.stringify(s)]));
    const claims: Claim[] = [...mine].map((id) => SCREEN_PREFIX + id);
    // An action that exists already goes with the screens that use it, when all of those are this agent's.
    for (const actionId of Object.keys(isObj(definition.actions) ? definition.actions : {})) {
        const users = [...text].filter(([, json]) => json.includes(`"${actionId}"`)).map(([id]) => id);
        if (users.length && users.every((id) => mine.has(id))) claims.push(ACTION_PREFIX + actionId);
    }
    return claims;
}
