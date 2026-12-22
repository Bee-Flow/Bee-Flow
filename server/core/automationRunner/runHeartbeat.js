// @typecheck
/**
 * The run's marker, lifecycle events and heartbeat (moved verbatim out of
 * execution.js's executeAutomation).
 *
 * acquireRunMarker / claimRunMarker decide whether a live run owns the
 * automation-level running marker (waiting for it, running alongside it, or
 * skipping the run); makeLifecycleEmitter builds the run's SSE emitter; and
 * startHeartbeat keeps the run row and the marker fresh while the run lives.
 *
 * Collaborators that sit inside the server's large import cycle (the
 * automation store, the engine, safety, cancellation, ...) are not required
 * here: execution.js hands them in as `deps` (its RUN_DEPS), so this module
 * stays outside that cycle (lint:scc-ratchet).
 */

const runEventBus = require('../runEventBus');
const log = require('../../telemetry/log');
const { writeRunOutcome, withLastOutput } = require('./runFinalize');
const { bestEffort } = require('../../utils/bestEffort');

/**
 * A live run that finds its automation ALREADY RUNNING.
 *
 * The automation-level marker (`automations.last_status = 'running'`) allows one
 * live run at a time, and a second one would be cancelled on the spot —
 * "Skipped: automation already running". For a manual click that is the right
 * answer. For an EVENT it is data loss: the Gmail poller has already advanced
 * its cursor, so the mail that arrived while a briefing was running is never
 * triaged. With several triggers on one automation those collisions stop being
 * rare, so event- and webhook-started runs WAIT for the marker — bounded,
 * polling — and only give up (cancelled) when the window passes.
 *
 * Resumes never wait: a resume continues alongside whatever holds the marker
 * (see the guard in executeAutomation).
 */
const { CONCURRENT_WAIT_MS } = require('./markerWait');
const { envInt } = require('../../utils/envNumber.mts');
const CONCURRENT_POLL_MS = Math.max(50, envInt('AUTOMATION_CONCURRENT_POLL_MS', 5_000, { min: 1 }));
const WAITS_FOR_MARKER = new Set(['app_event', 'webhook']);
const { triggerWait, capacityWait } = require('./triggerWait.mts');
const { releaseMarker } = require('./runFinalizeEffects');

/**
 * @param {{ wait?: boolean, token?: string, guard?: import('../../stores/automationStore/runClaims.mts').TriggerGuard, signal?: AbortSignal }} [options]
 */
async function acquireRunMarker(deps, automationId, triggerKind, options = {}) {
    const { wait = true, token = deps.engine.INSTANCE_ID, guard, signal } = options;
    const attempt = () => deps.automationStore.markRunning(automationId, token, guard);
    if (!wait || !WAITS_FOR_MARKER.has(triggerKind) || CONCURRENT_WAIT_MS <= 0) return attempt();
    return triggerWait.acquire(automationId, attempt, { waitMs: CONCURRENT_WAIT_MS, pollMs: CONCURRENT_POLL_MS, signal });
}

/**
 * The run's lifecycle emitter (a no-op for dry runs).
 * Every event carries `startedByUserId` (who started the run, null for a
 * trigger), so the stream can show a tester their own test runs only.
 * @param {{ run: RunRow, automation: RunAutomation, effectiveMode: string, startedByUserId?: string | null }} args
 */
function makeLifecycleEmitter({ run, automation, effectiveMode, startedByUserId = null }) {
    const starter = startedByUserId || run.startedByUserId || null;
    // Live run-lifecycle events for the executions UI's SSE stream. Skipped for
    // dry-runs (the executions table only shows live runs) and never allowed to
    // throw — emission must not break a run. Stamped with userId so the stream
    // route can scope events per-user, + automationId so a single-surface view
    // can filter. Attached to ctx so runDag can emit step.* with the same shape.
    // A run on its starter's own connections streams no data: the stream goes
    // to the owner, and the run's values belong to the starter.
    const hideData = run.connectionsMode === 'caller';
    const DATA_KEYS = ['error', 'output', 'input', 'summary'];
    /**
     * @param {string | symbol} type
     */
    const emitLifecycle = (type, rawExtra = {}) => {
        if (effectiveMode === 'dry_run') return;
        const extra = hideData ? Object.fromEntries(Object.entries(rawExtra).filter(([k]) => !DATA_KEYS.includes(k))) : rawExtra;
        try {
            runEventBus.emitRunEvent(type, {
                runId: run.id, automationId: automation.id, userId: automation.userId,
                // The JOURNEY this event belongs to. A run that continues a
                // paused one is a row the history does not list — it folds into
                // its head — so an event addressed only by runId would update
                // nothing, and the visible row would sit on "Still running…"
                // until a manual refresh.
                rootRunId: run.rootRunId || run.id,
                // A manual Test can use live connections. The same test bit
                // as the list query lets the log place it in the right view.
                ...(type === 'run.started' ? { isTest: !!run.isTest } : {}),
                startedByUserId: starter,
                ...extra,
            });
        } catch (err) { bestEffort('core/automationRunner/runHeartbeat:emitLifecycle', err); /* never break a run on telemetry */ }
    };
    return emitLifecycle;
}

function automaticTriggerGuard(automation, run, triggerKind, isResume) {
    if (isResume || run.parentRunId || run.startedByUserId) return undefined;
    if (!WAITS_FOR_MARKER.has(triggerKind) && !(triggerKind === 'incident' && run.queueAttempt)) return undefined;
    return { runId: run.id, userId: automation.userId, ...(run.queueAttempt ? { queueAttempt: run.queueAttempt } : {}) };
}

/**
 * Take the automation's running marker for a live run, or decide not to.
 *
 * @returns {Promise<{ ownsMarker: boolean, skipped: boolean, row: object|null }>}
 *   `skipped` with the cancelled run row (lastOutput attached) when the run
 *   was dropped because the automation was already running.
 */
async function claimRunMarker(deps, { automation, run, runPolicy, triggerKind, effectiveMode, isResume, startedAt, emitLifecycle, holdsMarker = true, markerClaimed = false, token = deps.engine.INSTANCE_ID, signal }) {
    // §WS2.4 — concurrency guard. markRunning atomically flips the automations
    // row to 'running' and RETURNS FALSE if a run is already in flight. We honour
    // that so two overlapping manual/webhook/event triggers don't execute the
    // same automation twice (duplicate side effects), and so a finishing sibling
    // can't clear the running marker out from under an active run (which would
    // defeat the reaper's crash recovery). Schedule runs are already claimed
    // atomically by claimDueAutomations(), and dry-runs are previews that must
    // never touch the marker — so only LIVE non-schedule runs mark/own it here.
    // `ownsMarker` then gates releaseAutomation in the finally so a dry-run can't
    // release a concurrent live run's marker.
    //
    // A RESUME is not a new trigger. resumeFromStep re-enters here with the
    // ORIGINAL run's triggerKind, so an approval decision or a form submission
    // was indistinguishable from a fresh webhook — and if any other live run of
    // the same automation happened to hold the marker at that moment, the approved
    // continuation was finalised as 'cancelled' having dispatched nothing. The
    // approve endpoint has already consumed the single-use token and stamped
    // the parent 'success' by then, and no endpoint can re-issue it, so the
    // approved work was simply lost. The run being resumed was accounted for
    // when it was triggered, and its marker was released when it PAUSED, so
    // there is nothing left to deduplicate: continue, but WITHOUT claiming
    // ownership of a marker another run holds (releasing it in the finally
    // would clear it out from under that run — the very hazard the guard
    // exists to prevent).
    // runPolicy.concurrency 'parallel' (handoff 5): a live run that finds the
    // automation busy runs ALONGSIDE it, exactly the way a resume does — it
    // takes the marker when it is free and never waits for it, and when it is
    // not free it runs without owning it (so it cannot release it from under
    // the run that does). 'serial' (the default) is today's behaviour.
    // The run's profile decides whether it takes part at all (`holdsMarker`,
    // runProfile.mts): only a PRODUCTION run claims the marker. A test, partial
    // or dry run never acquires it, never waits for it and never releases it —
    // the way a parallel run that finds the automation busy runs alongside it —
    // so a webhook arriving during a test is not skipped as "already running",
    // and a failed test does not write the automation's last status (RM-12).
    if (!holdsMarker) return { ownsMarker: false, skipped: false, row: null };
    const parallel = runPolicy.concurrency === 'parallel';
    let ownsMarker = effectiveMode === 'live';
    // Only an actual claim from the scheduler or serial event admission can
    // stand in for acquisition. A retry retains the original trigger kind,
    // but must never release another run's marker.
    if (!markerClaimed && effectiveMode === 'live') {
        // Event/webhook runs wait (bounded) for a busy automation instead of
        // being dropped — see acquireRunMarker. A resume never waits.
        const guard = automaticTriggerGuard(automation, run, triggerKind, isResume);
        const acquired = await acquireRunMarker(deps, automation.id, triggerKind, { wait: !isResume && !parallel, token, guard, signal });
        if (acquired === false && (isResume || parallel)) {
            log.warn(`[AutomationRunner] ${automation.id} already running — ${isResume ? `resuming run ${run.id} alongside it (a resume is a continuation, not a new trigger)` : `running ${run.id} alongside it (concurrency: parallel)`}`);
            ownsMarker = false;
        } else if (acquired === false || acquired === 'cancelled' || acquired === 'inactive') {
            const row = await stopQueuedRun(deps, { automation, run, triggerKind, effectiveMode, startedAt, emitLifecycle }, acquired);
            return { ownsMarker: false, skipped: true, row };
        }
    }
    return { ownsMarker, skipped: false, row: null };
}

async function stopQueuedRun(deps, { automation, run, triggerKind, effectiveMode, startedAt, emitLifecycle }, reason, expected = 'queued') {
    const { automationStore, clearRunCancellation } = deps;
    const error = reason === false ? 'Skipped: automation already running'
        : reason === 'inactive' ? 'The automation is no longer active for this owner.' : 'Cancelled before execution.';
    const durationMs = Date.now() - startedAt;
    clearRunCancellation(run.id);
    const updated = await automationStore.updateRun(run.id, {
        status: 'cancelled', finishedAt: new Date().toISOString(), durationMs,
        error, summary: reason === false ? 'Skipped — this automation was already running.' : error,
    }, { status: expected, ...(run.queueAttempt ? { queueAttempt: run.queueAttempt } : {}) });
    if (updated !== false) {
        await writeRunOutcome(deps, { runId: run.id, status: 'cancelled', cancelReason: reason === false ? 'already_running' : 'cancelled' });
        emitLifecycle('run.started', { triggerKind, mode: effectiveMode, title: automation.title || null, kind: automation.kind || 'automation', version: automation.version });
        emitLifecycle('run.finished', { status: 'cancelled', durationMs });
    }
    return withLastOutput(await automationStore.getRun(run.id).catch(() => ({ ...run, status: 'cancelled' })), null);
}

/** A cancellation can race even a successful acquisition. Never revive a
 * closed run or enter a step after a cancellation of the queued row. */
async function beginRun(deps, context) {
    const { automation, run, claim, signal } = context;
    const start = async () => {
        if (claim) await context.touchRunMarker();
        if (signal.aborted) return 'cancelled';
        return deps.automationStore.startWithinCapacity({
            automationId: automation.id, runId: run.id, userId: automation.userId, capacity: context.capacity,
            ...(run.queueAttempt ? { queueAttempt: run.queueAttempt } : {}),
            requireActive: !!automaticTriggerGuard(automation, run, context.triggerKind, context.isResume),
        });
    };
    const running = context.capacity
        ? await capacityWait.acquire(automation.id, start, { pollMs: Math.min(CONCURRENT_POLL_MS, 15_000), signal })
        : !signal.aborted && await deps.automationStore.updateRun(run.id, {
            status: 'running', startedAt: new Date().toISOString(),
        }, { status: 'queued', notCancelled: true, ...(run.queueAttempt ? { queueAttempt: run.queueAttempt } : {}) });
    const acquired = running !== false && running !== 'cancelled' && running !== 'inactive';
    if (acquired && !signal.aborted) return { started: true };
    try {
        const reason = running === 'inactive' ? running : 'cancelled';
        return { started: false, row: await stopQueuedRun(deps, context, reason, acquired ? 'running' : 'queued') };
    } finally {
        await releaseMarker(deps, { automation, claim, runStatus: 'cancelled', finishedAt: new Date().toISOString() });
    }
}

/** The marker refresh the heartbeat and a deadline extension call. */
function makeRunMarkerToucher(deps, { claim, automation, cancelController }) {
    const { automationStore } = deps;
    // Keep the AUTOMATIONS-row running marker fresh (A8 / W5-16).
    //
    // The run row has a heartbeat; the automations row had only
    // `running_started_at`, stamped once at claim time, and reapStuckAutomations
    // resets any row older than max(REAPER_FLOOR_MS, run_timeout_ms +
    // REAPER_BUFFER_MS) — at most ~61 minutes. A Wait step, meanwhile, extends
    // only the IN-PROCESS deadline (ctx.extendRunDeadline) and can legitimately
    // sleep for up to 24 hours. So a long wait had the row reaped out from
    // under a perfectly healthy run: the concurrency marker went away, and the
    // scheduler started a SECOND run of the same automation while the first was
    // still sleeping. Refreshing the marker from the same heartbeat that keeps
    // the run row alive makes both clocks derive from one fact — this runner
    // process is still here — instead of from two unrelated numbers. A crashed
    // pod stops heartbeating and is still reaped exactly as before.
    const touchRunMarker = async () => {
        if (!claim) return;
        try {
            const held = await automationStore.touchAutomationRunning?.(automation.id, claim.token);
            // A transient DB error says nothing about ownership. An explicit
            // false means the lease is gone. Stop before any further steps.
            if (held === false && !cancelController.signal.aborted) {
                log.warn(`[AutomationRunner] ${automation.id} lost its running claim; stopping the run`);
                cancelController.abort();
            }
        } catch (e) { bestEffort('core/automationRunner/runHeartbeat:touchRunMarker', e); }
    };
    return touchRunMarker;
}

/** Every active run has a database heartbeat, including previews. */
function startHeartbeat(deps, { effectiveMode, emitLifecycle, run, touchRunMarker }) {
    const { automationStore } = deps;
    const heartbeatTimer = setInterval(() => {
        automationStore.touchRunHeartbeat(run.id).catch((e) => bestEffort('core/automationRunner/runHeartbeat:startHeartbeat', e));
        if (effectiveMode === 'dry_run') return;
        emitLifecycle('step.heartbeat', { at: new Date().toISOString() });
        touchRunMarker();
    }, 15_000);
    heartbeatTimer.unref?.();
    return heartbeatTimer;
}

async function announceRun(run, onRunCreated) {
    // The public form needs the new run id before execution can pause.
    // Its session bookkeeping must not take a run down with it.
    if (typeof onRunCreated === 'function') {
        try { await onRunCreated(run); } catch (e) {
            log.warn(`[automationRunner] onRunCreated hook failed for run ${run.id}: ${/** @type {Error} */ (e).message}`);
        }
    }
}

module.exports = {
    announceRun, beginRun, acquireRunMarker, makeLifecycleEmitter, claimRunMarker, makeRunMarkerToucher, startHeartbeat };

/**
 * @typedef {import('./runSetup').RunAutomation} RunAutomation
 * @typedef {import('./runSetup').RunRow} RunRow
 * @typedef {import('./runSetup').RunDeps} RunDeps
 */
