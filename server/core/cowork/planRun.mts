/**
 * A Cowork item run AS ITS PLAN (executeTask in core/aiTaskRunner.js hands an item with an approved plan here): the
 * third run mode, next to a plain prompt and a run as an agent.
 *
 * What runs is the plan AS IT WAS APPROVED (stores/coworkPlans.mts keeps that copy), on the automation runner. The
 * automation the plan was made from only lends its identity (its owner, its organisation, the row its run history
 * hangs on): its own definition of the moment is never read, so a change to it does nothing until its owner approves
 * it as the item's next plan.
 *
 * Before the runner starts, the three things that make "what was approved" true are checked again, at every run:
 *
 *   - the stored copy still has the fingerprint it was approved with (a row changed behind the plan's back);
 *   - it is still a plan Cowork runs (core/cowork/plan/planChecks.mts: the rules may be stricter than when it was
 *     approved);
 *   - the automation behind it still exists, still belongs to the item's owner, and is not managed by a Solution
 *     stage (./plan/planSource.mts).
 *
 * A run that fails one of them does not start, and says which. The runner then applies its own gates (the owner's
 * account and organisation, the run policy, the Privacy Shield), as for any automation.
 *
 * The run's own notifications are held to the owner (./plan/planRunCopy.mts): the automation's notification settings
 * are not used, so nothing about the run reaches another person or a shared room, and the owner hears once.
 */

import { createRequire } from 'node:module';
import type { Definition, PlanFinding, ToolLookups } from './plan/planTypes.mts';
import { checkPlan } from './plan/planChecks.mts';
import { planFingerprint } from './plan/planPermissions.mts';
import { planViewOf } from './plan/planView.mts';
import { toolLookups } from './plan/planLookups.mts';
import { runCopyOf } from './plan/planRunCopy.mts';
import { effectiveIndependence, withAsks, type QuestionRoute } from './plan/planIndependence.mts';
import { questionRouteOf } from './deskQuestions.mts';
import { sinceTriggerData, type SinceDeps } from './sinceLastTime.mts';
import { asStartedBy } from './startKinds.mts';
import { trustedSteps } from './planTrust.mts';
import type { TrustRow } from '../../stores/coworkTrust.mts';
import { mayAskByLicence, type MayAsk } from './plan/planLicence.mts';
import { capLevel, policyOfOwner, type CoworkPolicy } from '../entitlements/coworkPolicy.mts';
import { unattendedRefusal } from './planPolicy.mts';
import { runMaxMs, RunDeadlineError, RunStoppedError } from './runDeadline.mts';
import type { RunCode } from './runCodes.mts';
import { isManagedByStage, planSourceOf, type SourceRow } from './plan/planSource.mts';
import type { RunLease } from './runLease.mts';
import { cancelEngineRun } from './runFence.mts';
import { claimAttempt, type ClaimStore } from './runClaim.mts';
import { aiFailedText, factsOf, incompleteText, outcomeOfRun, stepFailedFactsOf, type OutcomeFacts, type RunOutcome } from './runOutcome.mts';
import { recordedStepsOf, type RecordingDeps } from './replay/recordingOf.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info: (msg: string) => void; error: (...a: unknown[]) => void };

export interface PlanTask {
    id: string;
    userId: string;
    title?: string;
    /** How the item starts (./startKinds.mts). */
    triggerKind?: string | null;
    /** When the item last ran, and how that ended. */
    lastRunAt?: string | null;
    lastStatus?: string | null;
    [key: string]: unknown;
}

interface ApprovedPlan { id: string; automationId: string; definition: unknown; fingerprint: string }
type AutomationRow = SourceRow;
/** The terminal row the automation runner answers with. */
export interface AutomationRunRow { id?: string; status?: string; summary?: string | null; error?: string | null; lastOutput?: unknown }

export interface PlanRunStore extends ClaimStore {
    getApprovedPlan: (scheduleId: string) => Promise<ApprovedPlan | null>;
    linkPlanRun: (runId: string | null, link: { planId: string; automationRunId?: string | null; independence?: string | null; trustedSteps?: string[] | null }) => Promise<{ ours: boolean; stop: boolean } | void>;
    markCompleted: (id: string, result: string, close?: { runId?: string | null; waiting?: boolean; outcome?: OutcomeFacts | null }) => Promise<unknown>;
}

export interface PlanRunDeps {
    /** The failure path both other run modes use (core/aiTaskRunner.js failRun): mark, move on, notify. */
    failRun: (task: PlanTask, err: Error, opts: { manual: boolean; store: PlanRunStore; close?: { runId?: string | null; outcome?: OutcomeFacts | null } }) => Promise<unknown>;
    /** Move the schedule on after a run that finished (core/aiTaskRunner.js advanceAfterTaskRun). */
    advance: (task: PlanTask, opts: { manual: boolean; store: PlanRunStore; startTime: number }) => Promise<unknown>;
    NOTIFICATION: { category: string; link: string | null; prefix: string };
    getAutomation?: (id: string) => Promise<AutomationRow | null>;
    /** The automation is managed by a Solution stage (./plan/planSource.mts). */
    isManaged?: (automation: AutomationRow) => Promise<boolean>;
    executeAutomation?: (automation: AutomationRow, opts: Record<string, unknown>) => Promise<AutomationRunRow | null | undefined>;
    createNotification?: (n: Record<string, unknown>) => Promise<unknown>;
    lookups?: ToolLookups;
    /** Approvals are in the owner's licence: a level that asks needs them (./plan/planIndependence.mts). */
    mayAsk?: MayAsk;
    /** The owner's organisation's Cowork policy (../entitlements/coworkPolicy.mts). */
    policyOf?: (userId: string) => Promise<CoworkPolicy>;
    /** What the owner trusts per step and recipient (./planTrust.mts). */
    trustOf?: (scheduleId: string) => Promise<TrustRow[]>;
    /** Who decides the item's questions (./deskQuestions.mts: a desk role, or the colleague it is shared with), or null. */
    approverOf?: (scheduleId: string) => Promise<string | QuestionRoute | null>;
    /** Cancel a run of the automation engine (core/automationRunner/cancellation.js). */
    cancelRun?: (automationRunId: string) => Promise<unknown>;
    /** When the item's last good run started (./sinceLastTime.mts). */
    since?: SinceDeps;
    /** The recorded steps of an automation run (its whole journey), to read how it really ended (./runOutcome.mts). */
    recording?: RecordingDeps;
}

/** An event a plan starts on (./eventRun.mts): the run it claimed, and its data (outside text). */
export interface PlanEvent { runId?: string | null; plan?: boolean; payload?: Record<string, unknown> }

/** A run an AI step of the plan said it failed (./runOutcome.mts): the AI's reason, and the facts the row keeps. */
export class AiVerdictError extends Error {
    readonly outcome: OutcomeFacts;
    constructor(message: string, outcome: OutcomeFacts) {
        super(message);
        this.name = 'AiVerdictError';
        this.outcome = outcome;
    }
}

/** A run that failed at a step: the runner's error, and the facts the row keeps (./runOutcome.mts stepFailedFactsOf). */
export class StepFailedError extends Error {
    readonly outcome: OutcomeFacts;
    constructor(message: string, outcome: OutcomeFacts) {
        super(message);
        this.name = 'StepFailedError';
        this.outcome = outcome;
    }
}

/** A plan that may not run as it is: the owner has to look at it. */
export class PlanRefusedError extends Error {
    readonly runCode: RunCode = 'plan_refused';

    constructor(message: string) {
        super(message);
        this.name = 'PlanRefusedError';
    }
}

const PAUSED: ReadonlySet<string> = new Set(['awaiting_approval', 'awaiting_form', 'awaiting_confirm']);
/** What the engine says when a run took longer than it may (core/automationRunner/runDeadline.js). */
const ENGINE_TIMEOUT = 'Run hard timeout';
const TEXT_KEYS = ['body', 'text', 'message', 'content'];

/** The message a result step delivered (its output is { delivered: { title, body } }), else the output itself. */
function messageOf(out: unknown): unknown {
    const delivered = out && typeof out === 'object' ? (out as { delivered?: unknown }).delivered : undefined;
    return delivered && typeof delivered === 'object' ? delivered : out;
}

/**
 * What the run produced, in words: the text of its last step when it has one (the message a result step delivered
 * included), else the runner's summary.
 */
export function resultTextOf(row: AutomationRunRow | null | undefined): string {
    const out = messageOf(row?.lastOutput);
    if (typeof out === 'string' && out.trim()) return out;
    if (out && typeof out === 'object') {
        for (const key of TEXT_KEYS) {
            const value = (out as Record<string, unknown>)[key];
            if (typeof value === 'string' && value.trim()) return value;
        }
    }
    return typeof row?.summary === 'string' && row.summary.trim() ? row.summary : 'Done.';
}

function firstFinding(findings: PlanFinding[]): string {
    return findings[0]?.message ?? '';
}

/** The approved plan, if it may still run; throws PlanRefusedError with the reason when it may not. */
async function runnablePlan(task: PlanTask, store: PlanRunStore, lookups: ToolLookups, source: { getAutomation: NonNullable<PlanRunDeps['getAutomation']>; isManaged: NonNullable<PlanRunDeps['isManaged']> }) {
    const plan = await store.getApprovedPlan(task.id);
    if (!plan) throw new PlanRefusedError('This item has no approved plan any more.');
    const definition = plan.definition as Definition;
    if (planFingerprint(definition) !== plan.fingerprint) {
        throw new PlanRefusedError('The stored plan is not the one that was approved. Approve the plan again.');
    }
    // Checked as the item starts: an event's data is outside text (./startKinds.mts).
    const findings = checkPlan(asStartedBy(definition, task), lookups, true);
    if (findings.length > 0) {
        throw new PlanRefusedError(`This plan may not run as it is: ${firstFinding(findings)} Change the plan and approve it again.`);
    }
    const automation = await planSourceOf(plan.automationId, task.userId, source);
    if (!automation) {
        throw new PlanRefusedError('The automation behind this plan is gone or is no longer yours. Make a new plan for this item.');
    }
    return { plan, definition, automation };
}

function defaults(deps: PlanRunDeps) {
    return {
        getAutomation: deps.getAutomation ?? ((id: string) => (nodeRequire('../../stores/automationStore') as { getAutomation: (id: string) => Promise<AutomationRow | null> }).getAutomation(id)),
        isManaged: deps.isManaged ?? isManagedByStage,
        executeAutomation: deps.executeAutomation ?? ((a: AutomationRow, o: Record<string, unknown>) => (nodeRequire('../automationRunner') as { executeAutomation: (a: AutomationRow, o: Record<string, unknown>) => Promise<AutomationRunRow> }).executeAutomation(a, o)),
        createNotification: deps.createNotification ?? ((n: Record<string, unknown>) => (nodeRequire('../../stores/notificationStore') as { createNotification: (n: Record<string, unknown>) => Promise<unknown> }).createNotification(n)),
        lookups: deps.lookups ?? toolLookups(),
        mayAsk: deps.mayAsk ?? mayAskByLicence,
        policyOf: deps.policyOf ?? ((userId: string) => policyOfOwner(userId)),
        trustOf: deps.trustOf ?? ((id: string) => (nodeRequire('../../stores/coworkTrust.mts') as typeof import('../../stores/coworkTrust.mts')).coworkTrust().listTrust(id)),
        approverOf: deps.approverOf ?? ((id: string) => questionRouteOf(id)),
        cancelRun: deps.cancelRun ?? ((id: string) => cancelEngineRun({ automationRunId: id })),
        since: deps.since,
        // A runner handed in (a test's) has no history of its own unless it hands that in too.
        recording: deps.recording ?? (deps.executeAutomation ? null : recordingDeps()),
    };
}

function recordingDeps(): RecordingDeps {
    const store = () => nodeRequire('../../stores/automationStore') as RecordingDeps;
    return {
        getRun: (id) => store().getRun(id),
        getRunStepsForChain: (id) => store().getRunStepsForChain(id),
        getRunFullOutput: (runId, stepId, attempts) => store().getRunFullOutput(runId, stepId, attempts),
    };
}

/** How a run the runner called a success really ended (./runOutcome.mts); a success when it cannot be read. */
async function judged(row: AutomationRunRow | null | undefined, definition: Definition, d: ReturnType<typeof defaults>): Promise<RunOutcome> {
    if (!row?.id || !d.recording) return { kind: 'success', verdict: null };
    try {
        return outcomeOfRun(definition, await recordedStepsOf(row.id, d.recording), d.lookups);
    } catch (e) {
        log.error(`[AITaskRunner] could not read how plan run ${row.id} ended: ${(e as Error).message}`);
        return { kind: 'success', verdict: null };
    }
}

/**
 * The level this run uses, under the organisation's ceiling; a level that asks, when asking is not possible, refuses
 * the run, and so does an app the organisation does not let run unattended.
 */
async function levelOf(task: PlanTask, automation: AutomationRow, definition: Definition, d: ReturnType<typeof defaults>) {
    const policy = await d.policyOf(task.userId);
    const blocked = unattendedRefusal(definition, d.lookups, policy);
    if (blocked) throw new PlanRefusedError(blocked);
    const asks = await d.mayAsk({ userId: task.userId, organizationId: (automation as { organizationId?: string | null }).organizationId ?? null });
    let independence;
    try {
        independence = effectiveIndependence(capLevel(effectiveIndependence(task.independence, asks), policy.ceiling), asks);
    } catch (e) {
        throw new PlanRefusedError((e as Error).message);
    }
    // The steps the owner lets go on their own, when the ceiling allows it (./planTrust.mts).
    return { independence, trusted: trustedSteps(definition, await d.trustOf(task.id), policy.ceiling) };
}

/** Which step a run that did not finish failed at, as facts; null when it cannot be read or no step failed. */
async function failedAt(row: AutomationRunRow | null | undefined, definition: Definition, d: ReturnType<typeof defaults>): Promise<OutcomeFacts | null> {
    const status = row?.status ?? 'error';
    if (status === 'success' || PAUSED.has(status) || !row?.id || !d.recording) return null;
    try {
        return stepFailedFactsOf(definition, await recordedStepsOf(row.id, d.recording), d.lookups);
    } catch (e) {
        log.error(`[AITaskRunner] could not read where plan run ${row.id} failed: ${(e as Error).message}`);
        return null;
    }
}

/** A run that failed at a step keeps which step and why, in codes (the Overview says it in plain words): a throw. */
async function failIfStepFailed(row: AutomationRunRow | null | undefined, definition: Definition, d: ReturnType<typeof defaults>): Promise<void> {
    if (row?.status === 'cancelled') return;
    const failed = await failedAt(row, definition, d);
    if (failed) throw new StepFailedError(row?.error || row?.summary || 'The plan did not finish.', failed);
}

/** How a run the runner handed back ended, for Cowork: the text of its outcome, or a throw when it did not finish. */
function outcomeOf(row: AutomationRunRow | null | undefined): { text: string; paused: boolean } {
    const status = row?.status ?? 'error';
    if (PAUSED.has(status)) {
        return { text: 'This run is waiting for a decision. It continues when you have decided, under Approvals.', paused: true };
    }
    // Stopped by its owner (POST /:id/stop cancels the engine's run): their own choice, no failure.
    if (status === 'cancelled') throw new RunStoppedError();
    if (row?.error === ENGINE_TIMEOUT) throw new RunDeadlineError(runMaxMs());
    if (status !== 'success') throw new Error(row?.error || row?.summary || 'The plan did not finish.');
    return { text: resultTextOf(row), paused: false };
}

/** Tell the owner what a run produced. A failed notification never fails the run. */
async function announce(task: PlanTask, text: string, deps: PlanRunDeps, createNotification: NonNullable<PlanRunDeps['createNotification']>): Promise<void> {
    try {
        await createNotification({
            userId: task.userId, taskId: task.id, category: deps.NOTIFICATION.category,
            title: `${deps.NOTIFICATION.prefix}${task.title ?? ''}`, message: text, link: deps.NOTIFICATION.link,
            event: 'cowork_done',
        });
    } catch (e) {
        log.error(`[AITaskRunner] could not notify about plan run of ${task.id}: ${(e as Error).message}`);
    }
}

/** What closing a run that the runner handed back needs. */
interface CloseCtx { store: PlanRunStore; deps: PlanRunDeps; d: ReturnType<typeof defaults>; runId: string | null; byHand: boolean; startTime: number; lease: RunLease | null }

/**
 * A run that was stopped, or closed meanwhile, does not say how its engine run ended. One that reached a question before
 * it heard the stop does: the question waits for its owner, who decides there.
 */
async function assertStillOurs(row: AutomationRunRow | null | undefined, lease: RunLease | null): Promise<void> {
    try {
        await lease?.check();
    } catch (e) {
        if (!(e instanceof RunStoppedError && PAUSED.has(row?.status ?? ''))) throw e;
    }
}

/**
 * Close a run the runner handed back: as it really ended (./runOutcome.mts), never better than the runner said. The
 * runner's success is not yet Cowork's: a list step that found no list did not do its work, and an AI step may say it
 * failed; either only makes the run worse.
 */
async function closeEnded(task: PlanTask, row: AutomationRunRow | null | undefined, definition: Definition, c: CloseCtx): Promise<void> {
    await assertStillOurs(row, c.lease);
    await failIfStepFailed(row, definition, c.d);
    const ended = outcomeOf(row);
    const outcome = ended.paused ? null : await judged(row, definition, c.d);
    if (outcome?.kind === 'ai_failed') throw new AiVerdictError(aiFailedText(outcome.reason), { kind: 'ai_failed', stepId: outcome.stepId });
    const incomplete = outcome?.kind === 'incomplete';
    const text = incomplete ? incompleteText(outcome.unresolved) : ended.text;
    // The schedule moves on before the run closes: once the item stops saying 'running', a tick must not find
    // this moment still due. A run that waits for a decision closes as 'waiting' (./planRunFollowUp.mts).
    await c.deps.advance(task, { manual: c.byHand, store: c.store, startTime: c.startTime });
    const facts = outcome ? factsOf(outcome) : null;
    const closed = await c.store.markCompleted(task.id, text, { runId: c.runId, waiting: ended.paused, ...(facts ? { outcome: facts } : {}) });
    if (closed === false) return;
    // A plan that ends in a result for its owner has delivered it itself; one that does not, or that stopped
    // before its result step, is announced here. So is a run that did not do its work: its own result said
    // nothing was there, and the owner must not take that for the truth.
    if (incomplete || ended.paused || planViewOf(definition, c.d.lookups).makeUp.deliver === 0) await announce(task, text, c.deps, c.d.createNotification);
}

export interface PlanRunOptions {
    manual?: boolean; store: PlanRunStore; due?: boolean; trigger?: PlanEvent | null;
    /** The row this start claimed before (Run now). */
    claimed?: string | null;
    lease?: RunLease | null;
}

/** What linking the run heard about its row ends the lease when it has to; a store that says nothing says nothing. */
function hearLink(lease: RunLease | null, state: { ours: boolean; stop: boolean } | void): void {
    if (state) lease?.heard(state);
}

/**
 * The engine's run exists now, and no step of it has started: from here on it ends with the run. A stop, or a close, that
 * came before this moment is heard here and cancels it before its first step; so does a link that cannot be written, or
 * nobody could stop it.
 */
async function followEngineRun(automationRunId: string | null, c: { runId: string | null; planId: string; store: PlanRunStore; lease: RunLease | null; cancelRun: (id: string) => Promise<unknown> }): Promise<void> {
    if (automationRunId) c.lease?.follow(() => c.cancelRun(automationRunId));
    try {
        hearLink(c.lease, await c.store.linkPlanRun(c.runId, { planId: c.planId, automationRunId }));
    } catch (e) {
        // Said once more and awaited: the engine's first step asks the row.
        if (automationRunId) await c.cancelRun(automationRunId);
        throw e;
    }
}

/**
 * Run one item as its approved plan. `manual`: a person pressed Run now. `due`: the scheduler tick started this for a
 * due moment (the claim then asks that it still is, ./runClaim.mts).
 */
export async function executePlanRun(
    task: PlanTask,
    { manual = false, store, due = false, trigger = null, claimed = null, lease = null }: PlanRunOptions,
    deps: PlanRunDeps,
): Promise<void> {
    const startTime = Date.now();
    const d = defaults(deps);
    // An event already claimed its run (./eventRun.mts); the clock and Run now claim one here.
    const attempt = await claimAttempt(store, task, { manual, due, runId: trigger?.runId ?? claimed, lease });
    if (!attempt) return;
    // A run an event started is not the item's moment: it neither moves the clock nor switches a one-off item off.
    const byHand = manual || !!trigger;
    log.info(`[AITaskRunner] Executing ${task.id} as its plan`);
    try {
        const { plan, definition, automation } = await runnablePlan(task, store, d.lookups, d);
        // The level is kept on the run: after a pause the journey continues with the questions it started with.
        const { independence, trusted } = await levelOf(task, automation, definition, d);
        hearLink(lease, await store.linkPlanRun(attempt.runId, { planId: plan.id, independence, trustedSteps: [...trusted] }));
        await lease?.check();
        // A spread without the row's own copies: the runner executes exactly the definition handed in
        // (core/automationRunner/definitionForRun.js). 'manual' is its live production run.
        // The row's own time limit is held to Cowork's as well (./plan/planRunCopy.mts holds the run policy's).
        const limited = typeof automation.runTimeoutMs === 'number' ? { runTimeoutMs: Math.min(automation.runTimeoutMs, runMaxMs()) } : {};
        const row = await d.executeAutomation({ ...automation, ...limited, definition: runCopyOf(withAsks(definition, independence, d.lookups, trusted, await d.approverOf(task.id))) }, {
            triggerKind: 'manual',
            // "Only what is new since last time": {{trigger.output.since}} (./sinceLastTime.mts); an event adds its data.
            triggerPayload: { ...(await sinceTriggerData(task, new Date(), d.since)), ...(trigger?.payload ?? {}) },
            mode: 'live',
            startedByUserId: task.userId,
            onRunCreated: (run: { id?: string }) => followEngineRun(run?.id ?? null, { runId: attempt.runId, planId: plan.id, store, lease, cancelRun: d.cancelRun }),
        });
        await closeEnded(task, row, definition, { store, deps, d, runId: attempt.runId, byHand, startTime, lease });
    } catch (caught) {
        const reason = lease ? lease.reasonFor(caught) : caught;
        const err = reason instanceof Error ? reason : new Error(String(reason));
        log.error(`[AITaskRunner] Plan run of ${task.id} failed:`, err.message);
        const outcome = err instanceof AiVerdictError || err instanceof StepFailedError ? { outcome: err.outcome } : {};
        await deps.failRun(task, err, { manual: byHand, store, close: { runId: attempt.runId, ...outcome } });
    }
}
