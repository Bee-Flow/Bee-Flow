/**
 * How the work of a loop reaches the app in a team run (the run is ./teamRun.mts):
 *
 *   mayWrite   the run may still write: it was not stopped, and it is still the run that holds the
 *              app. Asked immediately before every landing and before the checks of the whole app,
 *              so a stop, or a run that lost the app to another run, writes nothing after it.
 *   land       one agent's finished part, one landing at a time (./landing.mts)
 *   settle     after a loop: save a finished part, leave an unfinished one as it was, and say so
 *              on the agent's row. The editor gets the app as it is stored with the landing
 *              (`draft`, `landed`: the agent), before anything else of the run.
 *   tellHeld   what waits for the owner of the app, told to the person
 *
 * A landing that carries the app's own settings brings the app's card (name, description, icon)
 * in step with them in an owner's run, as the assistant's own save does.
 */

import { createRequire } from 'node:module';
import { COORDINATOR } from './ownership.mts';
import type { LoopResult } from './agentLoop.mts';
import { landAgent, readBase } from './landing.mts';
import type { LandOutcome, StagedAgent } from './landing.mts';
import { validation } from './checks.mts';
import type { AgentDraft } from './agentGate.mts';
import type { RebaseOutcome } from '../../../../appStudio/builderTools/definitionRebase.mts';
import { APP_PART } from '../../../../appStudio/definitionParts.mts';
import { tellHeldForOwner } from '../builderSaves.mts';
import type { HeldForOwner } from '../builderSaves.mts';
import { draftEvent } from '../draftEvent.mts';
import { agentName, msg } from './runMsg.mts';
import type { Msg } from './runMsg.mts';
import type { AgentRow, AgentRowState } from './runTypes.mts';
import type { TeamRun } from './teamRun.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

const bestEffort = (where: string, e: unknown): void => (nodeRequire('../../../../utils/bestEffort') as { bestEffort: (w: string, e: unknown) => void }).bestEffort(`usecases/ai/appStudioBuilder/team/runSaving:${where}`, e);

/**
 * Whether the run may still write to the app. A run that no longer holds the app's lease (another
 * run took it) stops here, whatever its own heartbeat has noticed so far.
 */
export async function mayWrite(run: TeamRun): Promise<boolean> {
    if (run.isStopped()) return false;
    const held = run.input.holdsLease ? await run.input.holdsLease().catch(() => true) : true;
    if (!held) run.input.abort.abort();
    return held && !run.isStopped();
}

/** Land one agent at a time: two landings of one run never race each other for the app's row. Null: the run may not write any more. */
export function land(run: TeamRun, staged: StagedAgent): Promise<LandOutcome | null> {
    const { input } = run;
    const io = {
        appId: input.appId, role: input.role, actorId: input.actorId, ownership: run.ownership, deps: run.partDeps,
        replay: input.deps.replay ?? ((draft: AgentDraft, newer: Obj) => (nodeRequire('../../../../appStudio/builderTools') as {
            turnRebase: (d: AgentDraft) => (n: Obj) => Promise<RebaseOutcome>;
        }).turnRebase(draft)(newer)),
    };
    // Asked when its turn comes, not when it was queued: a stop while it waited behind another landing counts.
    const next = run.landing.then(async () => ((await mayWrite(run)) ? landAgent(io, staged) : null));
    run.landing = next.catch(() => undefined);
    return next;
}

/**
 * The app as it is stored now, to the editor, with the agent whose work just landed (`landed`).
 * It leaves with the landing, before anything else of the run: the editor shows a landed part
 * whole and at once, not card by card as it shows one assistant's own steps.
 */
export async function sendDraft(run: TeamRun, landedBy: string): Promise<void> {
    const read = await readBase(run.partDeps, run.input.appId);
    if (!read) return;
    const event = await draftEvent({ appId: run.input.appId, def: read.base.definition, version: read.base.version, orgId: run.input.orgId });
    run.input.send('draft', { ...event, landed: landedBy });
}

/** The app's card follows the settings that just landed. The owner's only: a builder's run never renames the card. */
async function syncCard(run: TeamRun): Promise<void> {
    if (run.input.role !== 'owner') return;
    try {
        const read = await readBase(run.partDeps, run.input.appId);
        const meta = read?.base.definition.meta as { name?: string; description?: string; icon?: string } | undefined;
        if (!read || !meta) return;
        const store = nodeRequire('../../../../stores/studioAppStore') as { updateStudioApp: (appId: string, fields: Obj, ownerId: string) => Promise<unknown> };
        await store.updateStudioApp(run.input.appId, { name: meta.name || 'Untitled app', description: meta.description || '', icon: meta.icon || null }, read.app.userId);
    } catch (e) { bestEffort('syncCard', e); /* the card is cosmetic: the definition holds the truth */ }
}

/** One usage row per loop, under the run's id: the cost of a run is one roll-up, as for a swarm run. */
export function logLoopUsage(run: TeamRun, row: AgentRow, result: LoopResult): void {
    const { input } = run;
    const log = input.deps.logUsage ?? ((entry: Obj) => (nodeRequire('../../../../stores/usageStore') as { logUsage: (e: Obj) => Promise<unknown> }).logUsage(entry));
    const { usageTotalsLogFields } = nodeRequire('../../../../core/providers/usageNormalizer') as { usageTotalsLogFields: (t: unknown) => Obj };
    Promise.resolve(log({
        user_id: input.actorId, organization_id: input.orgId, agent_id: input.appId,
        // The model this loop ran on: the agents may work on another tier than the coordinator.
        agent_name: `App builder team: ${row.title}`, agent_type: 'studio_app_builder', model: result.modelId,
        ...usageTotalsLogFields(result.usageTotals), duration_ms: Date.now() - result.startedAt, source: 'studio_app_builder_team',
        conversation_id: input.sessionId, stop_reason: result.end,
        swarm_run_id: run.runId, parent_call_id: run.runId,
    })).catch((e: unknown) => bestEffort('logUsage', e));
}

export async function tellHeld(run: TeamRun, held: HeldForOwner[], proseParts: string[]): Promise<void> {
    if (!held.length) return;
    run.waitsForOwner += held.length;
    await tellHeldForOwner(held, { send: run.input.send, proseParts, locale: run.input.locale });
}

/** A part that ran out of rounds lands only when it is valid as it stands. */
function invalidOwnPart(run: TeamRun, agentId: string, result: LoopResult): boolean {
    if (!result.ranOut) return false;
    return validation(result.draft).findings.some((f) => (run.ownership.ownerOf(f.claim) ?? COORDINATOR) === agentId);
}

export interface SettleOpts {
    /** The loop was a fix of a part that already landed: a fix that does not land leaves the part as it was built. */
    fix?: boolean;
    /** The agent the loop worked as, when its row is shared with other work of the same agent. */
    agentId?: string;
    /** The agent has more work after this loop: its row stays at work. */
    more?: boolean;
}

/** After a loop: save a finished part, leave an unfinished one as it was, and say so on the agent's row. */
export async function settle(run: TeamRun, row: AgentRow, result: LoopResult, opts: SettleOpts = {}): Promise<boolean> {
    logLoopUsage(run, row, result);
    const agentId = opts.agentId ?? row.id;
    // An agent that did not build all it was given never reads "done", whatever lands after (./agentWork.mts).
    const doneState = (): AgentRowState => (run.unfinished.has(row.id) ||
        [...run.failedFixes.keys()].some(id => run.rowOf(id) === row) ? 'failed' : 'done');
    const fail = (state: AgentRowState, error: Msg | null): boolean => {
        // The original work remains saved. Keep one current issue per
        // assignment, including when a later repair replaces an earlier one.
        if (opts.fix && state !== 'stopped') run.failedFixes.set(agentId, msg('left_fix_failed', { agent: agentName(row), reason: error ?? '' }));
        run.emit(row, { state, error, activity: null });
        return false;
    };
    const done = (parts = 0): boolean => {
        run.finished.add(agentId);
        run.failedFixes.delete(agentId);
        const state = opts.more ? 'working' : doneState();
        run.emit(row, { state, error: state === 'done' ? null : row.error, activity: null, parts: row.parts + parts });
        return true;
    };
    if (result.end !== 'finished') return fail(result.end === 'stopped' ? 'stopped' : 'failed', result.error);
    if (invalidOwnPart(run, agentId, result)) return fail('failed', msg('why_rounds'));
    if (!result.staged) {
        if (result.turn.builtThisTurn) run.changed = true;
        return done();
    }
    run.emit(row, { state: 'saving', activity: null });
    const landed = await land(run, result.staged);
    // The run was stopped, or lost the app, before this part's turn to land: it is not saved.
    if (!landed) return fail('stopped', null);
    if (!landed.landed) return fail('failed', landed.error);
    if (landed.parts.length) {
        run.changed = true;
        await sendDraft(run, agentId);
        if (landed.parts.includes(APP_PART)) await syncCard(run);
    }
    await tellHeld(run, landed.held as HeldForOwner[], result.proseParts);
    return done(landed.parts.length);
}
