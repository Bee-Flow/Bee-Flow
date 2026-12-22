// @typecheck
/**
 * Resuming a paused run (extracted verbatim from automationRunner.js).
 *
 * A run that stopped on an approval or a form page continues here: the ancestor
 * chain is replayed into runState, the awaited decision is injected as the
 * boundary step's output, and executeAutomation re-enters the DAG past it.
 */

const automationStore = require('../../stores/automationStore');
const { isTruncatedOutput } = require('../../stores/automationStore/payloadTruncation');
const { replayEntryFromRow, withFullOutput, loadRunStepsForRuns } = require('./replaySeeding');
const { gapsReadAfterPause } = require('./replayGaps');
const { executeAutomation } = require('./execution');
const { automationForRun, withWorkingSettings } = require('./definitionForRun');
const { canReadRunData, isCallerRun } = require('../../auth/callerRunVisibility');
const { HttpError } = require('../http/errors');
// The paused run's profile decides what the continuation is (runProfile.mts),
// and the default decision has the one approval output shape (approvalOutput.mts).
const { profileOfRun } = require('../automationModel/runProfile.mts');
const { approvalOutput } = require('../automationModel/approvalOutput.mts');
const { checkpointForResume } = require('./walkCheckpoint.mts');
const { heldDefinitionOf } = require('./heldDefinitions');

/**
 * Continue a paused run from its awaiting step.
 *
 * `rootStepId` defaults to the one the paused run recorded (`root_step_id`,
 * automation-multi-trigger-2026-09): an automation entered through a SECONDARY
 * trigger must not resume from the primary one — the approval decision would then
 * re-enter a DAG with no replay data on the primary path and drain to
 * "success" having dispatched nothing. A caller that knows better (the public
 * form resume reads it off the form session) may still pass it explicitly.
 * `triggerHeaders` do not survive on the row, so `trigger.headers.*` bindings
 * resolve to nothing after a pause unless the caller passes them back in.
 */
/**
 * The statuses that mean "this run is mid-journey, waiting on a human".
 * Resuming one of those CONTINUES that journey; resuming anything else (a
 * failed run, a finished one) is a fresh attempt that deserves its own line in
 * the history. See resumeFromStep's rootRunId below.
 */
const { isDurableWait } = require('../automationModel/durableWait.mts');
const PAUSED_STATUSES = new Set(['awaiting_form', 'awaiting_approval', 'awaiting_confirm', 'awaiting_time', 'awaiting_callback']);

/**
 * The automation a paused run continues on: the definition of the version it
 * STARTED on. Also read by automation/approvalDecision.js, which must look at
 * the same definition to know whether a reject has a branch to continue on.
 * @param {{ automationId: string, userId?: string | null, version?: number | null, triggerKind?: string | null, isTest?: boolean | null }} original  the paused run row
 */
async function automationToResume(original) {
    const stored = await automationStore.getAutomation(original.automationId);
    if (!stored) throw new HttpError(409, 'resume_automation_missing', `Automation ${original.automationId} not found`);
    if (original.userId && stored.userId !== original.userId) {
        throw new HttpError(409, 'resume_owner_changed', 'The owner changed while this run was waiting. Start a new run.');
    }
    // A feature that started this journey on a definition of its own keeps it to the end (./heldDefinitions.js).
    const held = await heldDefinitionOf(original);
    if (held) return { ...automationForRun(stored, { mode: 'live', triggerKind: original.triggerKind, isTest: !!original.isTest }), definition: held, version: original.version ?? null };
    // A resumed run finishes on the definition of the version it STARTED on
    // (handoff 5). Since the live split, the stored row can hold two copies,
    // and either may have moved on while the run waited for an approver or a
    // visitor: a publish in between must not graft the rest of a new flow
    // onto the first half of the old one. The snapshot of that version is the
    // truth; a legacy run whose version was never snapshotted falls back to
    // the copy a run of this kind would execute today.
    const pinned = typeof automationStore.getVersionDefinition === 'function'
        ? await automationStore.getVersionDefinition(stored.id, original.version)
        : null;
    const fallback = automationForRun(stored, { mode: 'live', triggerKind: original.triggerKind, isTest: !!original.isTest });
    if (!pinned && original.version != null && fallback.version != null && original.version !== fallback.version) {
        throw new HttpError(409, 'resume_version_missing', 'This run’s original version is no longer available. Start a new run.');
    }
    // Spread, then pin: the spread drops the row's non-enumerable live copy,
    // so executeAutomation runs exactly this definition. The pinned steps keep
    // the working copy's SETTINGS (notifications, run policy, app buttons):
    // those apply at once, also to a run that was waiting (definitionForRun.js).
    return {
        ...fallback,
        definition: pinned ? withWorkingSettings(pinned, stored.definition) : fallback.definition,
        version: pinned ? original.version : fallback.version,
    };
}

/** @typedef {NonNullable<Awaited<ReturnType<typeof automationStore.getRun>>>} RunRow */
/** @typedef {Awaited<ReturnType<typeof automationStore.getRunSteps>>[number]} StepRow */
/** @typedef {{ output: unknown, status: string }} ReplayEntry  what runDag replays for one step */

/** Validate every ancestor before reading any of its step values. */
function mayReplayParent(parent, original) {
    if (!parent || parent.automationId !== original.automationId || parent.userId !== original.userId) return false;
    if (parent.mode === 'dry_run' && original.mode !== 'dry_run') return false;
    if (isCallerRun(parent) && !isCallerRun(original)) return false;
    return canReadRunData(parent, original.startedByUserId);
}

const missingHistory = () => new HttpError(409, 'resume_history_missing', 'This run’s previous results are unavailable. Start a new run.');

/** A retry can point outside its journey, but a pause must keep the same parent. */
function resumeCheckpoint(original, boundary, triggerId) {
    const checkpoint = checkpointForResume(original.profile, boundary, triggerId);
    if (checkpoint?.parentRunId !== undefined && checkpoint.parentRunId !== (original.parentRunId ?? null)) {
        throw missingHistory();
    }
    return checkpoint;
}

/** Walk backwards only inside this journey. A fresh retry links to the old run for history. */
function readablePath(original, byId, boundary) {
    const seen = new Set([original.id]);
    let id = original.id === boundary ? null : original.parentRunId;
    while (id) {
        const parent = byId.get(id);
        if (seen.has(id) || !mayReplayParent(parent, original)) throw missingHistory();
        seen.add(id);
        id = id === boundary ? null : parent.parentRunId;
    }
    if (boundary && !seen.has(boundary)) throw missingHistory();
    return [...seen].reverse();
}

/**
 * A partial replay can use several earlier runs, or several pages of a
 * single run. Restore only the approved rows, before this journey's own
 * steps. Never substitute newer data if a recorded attempt disappeared.
 * @param {import('./walkCheckpoint.mts').SeedRow[]} sources
 * @param {Map<string, StepRow[]>} steps
 */
function selectedRows(sources, steps) {
    const selected = new Map(sources.map(s => [s.stepId, s]));
    const found = new Map();
    for (const id of new Set(sources.map(s => s.runId))) {
        for (const row of steps.get(id) || []) {
            const source = selected.get(row.stepId);
            if (!row.parentStepId && source?.runId === id && source.attempts === (row.attempts ?? 1)) found.set(row.stepId, row);
        }
    }
    if (found.size !== sources.length) throw missingHistory();
    return [...found.values()];
}

/**
 * Validate every parent and seed before reading any step values. Older
 * partial runs did not record their seed coordinates and follow their
 * parent links as before.
 * @param {RunRow} original
 * @param {import('./walkCheckpoint.mts').SeedRow[]} [sources]
 * @returns {Promise<StepRow[]>}
 */
async function resumeRows(original, sources) {
    const legacy = !sources && (original.triggerKind === 'manual_step' || profileOfRun(original).origin === 'builder_step'
        || Array.isArray(original.profile?.walk?.liveStepIds));
    const boundary = legacy ? null : original.rootRunId;
    const seedIds = [...new Set((sources || []).map(s => s.runId))];
    if (!seedIds.length && (original.id === boundary || (!boundary && !original.parentRunId))) {
        return automationStore.getRunSteps(original.id);
    }
    const links = await automationStore.getRunAncestry(original.id, boundary, seedIds);
    const byId = new Map(links.map(run => [run.id, run]));
    const ids = readablePath(original, byId, boundary);
    if (seedIds.some(id => !mayReplayParent(byId.get(id), original))) throw missingHistory();
    const steps = await loadRunStepsForRuns([...seedIds, ...ids]);
    return [...selectedRows(sources || [], steps), ...ids.flatMap(key => steps.get(key) || [])];
}

/**
 * Replay entries from recorded step rows, plus the steps whose only row is a
 * truncation sentinel with no full copy kept (BFSF-435): stepId → original
 * size. See replayGaps.js. Later runs are merged last so a step re-executed
 * live wins over its cached ancestor.
 * @param {StepRow[]} previousSteps
 * @returns {Promise<{ replayedStepState: Record<string, ReplayEntry>, gaps: Map<string, number | null> }>}
 */
async function replayFromRows(previousSteps) {
    /** @type {Record<string, ReplayEntry>} */
    const replayedStepState = {};
    /** @type {Map<string, number | null>} */
    const gaps = new Map();
    for (const row of previousSteps) {
        if (!row.stepId || PAUSED_STATUSES.has(row.status)) continue;
        // Layer sub-steps (parent_step_id set, ids like 'cl1/out') are not
        // nodes of the parent graph — replaying them would pollute
        // runState.steps with ids no binding can reference. Retry-from-step
        // granularity stays parent-graph: re-running a call_layer step
        // re-executes the WHOLE layer.
        if (row.parentStepId) continue;
        // An output over the run history's cap was persisted as a sentinel.
        // It is not the output, and this resume will not run the step again
        // to get it: swap in the full copy the store kept beside the row.
        const s = await withFullOutput(row);
        // acceptSynthetic: 'pinned' and 'skipped' rows carry a real recorded
        // output and the resume never dispatches those steps again — dropping
        // them made them vanish from runState entirely, which for a PINNED
        // BRANCHER threw "Replay missing branch label" and left the approval
        // impossible to complete (W5-14). Rows are ordered by attempts ASC, so
        // a final handled_error still wins over the earlier 'error' attempts.
        const entry = replayEntryFromRow(s, s.stepId, { acceptSynthetic: true });
        if (entry) {
            replayedStepState[s.stepId] = entry;
            gaps.delete(s.stepId);
        } else {
            delete replayedStepState[s.stepId];
            if (isTruncatedOutput(s.output)) gaps.set(s.stepId, Number(s.output.originalBytes) || null);
            else gaps.delete(s.stepId);
        }
    }
    return { replayedStepState, gaps };
}

/**
 * Replay state from previously-recorded step rows, so binding expressions
 * like {{steps.stepX.output.field}} resolve to what they resolved to in the
 * original run; then the definition's pins and the decision at the boundary.
 * @param {RunRow} original  the paused run row
 * @param {Awaited<ReturnType<typeof automationToResume>>} automation  the automation the run continues on
 * @param {string} fromStepId
 * @param {{ decision: Record<string, unknown> | null, userId: string | null, sources?: import('./walkCheckpoint.mts').SeedRow[] }} answer
 */
async function replayStateForResume(original, automation, fromStepId, { decision, userId, sources }) {
    const previousSteps = await resumeRows(original, sources);
    const { replayedStepState, gaps } = await replayFromRows(previousSteps);
    // Definition-level pins win over history, exactly as they do for a partial
    // run — a step pinned since the pause must serve its pin on the resume too,
    // and a pinned step that never got as far as recording a row would
    // otherwise be a hole in the replay.
    for (const s of (automation.definition?.steps || [])) {
        if (s?.pinnedOutput !== undefined && s?.pinnedOutput !== null) {
            replayedStepState[s.id] = { output: s.pinnedOutput, status: 'success' };
        }
    }
    // Inject the synthetic decision output for the resumption-boundary step.
    if (fromStepId) {
        replayedStepState[fromStepId] = {
            output: decision || approvalOutput({ approved: true, by: userId }),
            status: 'success',
        };
    }
    return { replayedStepState, gaps };
}

/**
 * `continuesJourney`: the continuation belongs to the paused run's journey even
 * though that run is no longer in a paused status — the reaper closes an
 * expired approval before it learns the approval has an expired branch to
 * continue on (approvalExpiry.mts).
 * @param {string | null} runId
 * @param {string} fromStepId
 * @param {{ decision?: Record<string, unknown> | null, userId?: string | null, rootStepId?: string | null,
 *   triggerHeaders?: Record<string, string> | null, onRunCreated?: ((run: { id?: string }) => unknown) | null,
 *   queueClaim?: import('../../stores/automationStore/queueRecovery').QueueClaim | null,
 *   waitHandoff?: import('../automationModel/durableWait.mts').WaitHandoff | null,
 *   formLease?: import('../../stores/automationStore/queuedForm.mts').FormLease | null,
 *   onRunFinished?: ((run: unknown) => unknown) | null, continuesJourney?: boolean, claimFormPage?: boolean }} [options]
 */
async function resumeFromStep(runId, fromStepId, { decision = null, userId = null, rootStepId = null, triggerHeaders = null, onRunCreated = null, onRunFinished = null, continuesJourney = false, claimFormPage = false, formLease = null, waitHandoff = null, queueClaim = null } = {}) {
    const original = await automationStore.getRun(runId);
    if (!original) throw new Error(`Run ${runId} not found`);
    if (queueClaim && (original.status !== 'success' || original.id !== queueClaim.run.parentRunId
        || original.userId !== queueClaim.run.userId || original.automationId !== queueClaim.run.automationId
        || original.rootRunId !== queueClaim.run.rootRunId || !decision || queueClaim.stepId !== fromStepId)) {
        throw missingHistory();
    }
    if (isDurableWait(original.status) || waitHandoff) {
        if (!waitHandoff || original.status !== 'awaiting_' + waitHandoff.kind || original.id !== waitHandoff.id
            || original.awaitingStepId !== fromStepId || waitHandoff.stepId !== fromStepId || formLease || claimFormPage) {
            throw new HttpError(409, 'run_changed', 'This wait has changed. Reload the run.');
        }
    }
    const automation = await automationToResume(original);

    const root = rootStepId ?? original.rootStepId ?? null;
    const checkpoint = resumeCheckpoint(original, fromStepId, root || automation.definition?.trigger?.id);
    const { replayedStepState, gaps } = await replayStateForResume(original, automation, fromStepId, { decision, userId, sources: checkpoint?.seedRows });

    // The continuation is the SAME kind of run as the one that paused (a resume
    // never changes kind): a dry run stays a dry run, so the writes after the
    // answer stay simulated; a partial run keeps its bound, so "Execute this
    // step" on an approval or form page stops after that step instead of running
    // the rest of the flow live (RM-1, F3). runDag stops after a REPLAYED target
    // too, which is what the boundary step is here. A legacy row derives the
    // profile it ran with (live, no bound), so it resumes exactly as before.
    const profile = profileOfRun(original);

    return await executeAutomation({
        ...automation,
    }, {
        triggerKind: original.triggerKind || 'manual',
        triggerPayload: original.triggerPayload || null,
        triggerHeaders,
        mode: profile.kind === 'dry' ? 'dry_run' : 'live',
        untilStepId: profile.stopAfterStepId,
        profileOverride: profile,
        parentRunId: runId,
        ...(queueClaim ? { queueClaim } : {}),
        ...(waitHandoff ? { handoff: waitHandoff } : {}),
        ...(formLease ? { formLease } : {}),
        ...(claimFormPage ? { handoff: { kind: 'form', id: original.id, stepId: fromStepId } } : {}),
        // Continuing a pause keeps the journey the visitor started, so the
        // history shows their three-question form as ONE run instead of one row
        // per answer. A retry of a run that already ended is a new journey.
        rootRunId: (continuesJourney || PAUSED_STATUSES.has(original.status)) ? (original.rootRunId || original.id) : null,
        onRunCreated,
        onRunFinished,
        replayState: replayedStepState,
        // The gaps a step after the pause reads: runDag fails the run when it
        // reaches one instead of replaying a hole (BFSF-435).
        replayGaps: gapsReadAfterPause(automation.definition, fromStepId, gaps, checkpoint?.pending),
        checkpoint,
        skipUntilStepId: fromStepId,
        rootStepId: root,
        // A resumed test run is still a test run (the Runs tab's filter).
        isTest: !!original.isTest || profile.kind !== 'production',
        startedByUserId: original.startedByUserId || null,
        // A run that began on its starter's own connections keeps them, whatever
        // the setting says by now.
        lockedConnectionsMode: original.connectionsMode || null,
    });
}

module.exports = { resumeFromStep, automationToResume };
