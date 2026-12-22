// @typecheck
/**
 * Top-level run orchestration (extracted verbatim from automationRunner.js).
 *
 * executeAutomation creates the run row, builds runState + ctx, dispatches every
 * step through the engine's handlers and finalises the run (notifications,
 * schedule advancement, marker release). The rules it applies on the way — which
 * organisation a run belongs to, which port a disabled brancher passes through,
 * and the in-memory `lastOutput` on the row it returns — live here with it.
 *
 * Leaf relative to the rest of the runner: resume.js, stepAsTool.js,
 * partialRuns.js and the scheduler ticks all call INTO this module.
 *
 * This file keeps the ORDER of a run; each stage lives in its own module:
 *   runSetup.js      organisation, entered trigger, live/working copy, run
 *                    state, token vault, owner identity
 *   runHeartbeat.js  running marker, lifecycle events, heartbeat
 *   runContext.js    ctx, resume boundary, Privacy Shield gate on the payload
 *   stepDispatch.js  dispatchStep (leaf switch, forEach, pins, retries, pauses)
 *   runDeadline.js   the DAG raced against the time budget and cancel signal
 *   runFinalize.js   error class, summary, terminal row, outcome, release,
 *                    notifications, schedule advancement
 * Those modules take the collaborators inside the server's large import cycle
 * from RUN_DEPS below instead of requiring them, so they stay out of it.
 */

const automationStore = require('../../stores/automationStore');
const { buildTriggerState } = require('./triggerState');
// The run-outcome resolver is automation/'s, reached through ./featurePorts.js.
const { runnerPort } = require('./featurePorts');
const {
    registerRunCancellation,
    clearRunCancellation,
    isCancelRequested,
} = require('./cancellation');
// Safety/monitoring backbone — PII + regex guardrails + egress logging, mirroring
// the agent/direct-chat pipeline so automations stop bypassing those controls.
const safety = require('./safety');
const { createTokenVault, defaultPersist } = require('./tokenVault');

// §WS5 — execution primitives live in ./engine.js. Copied at load, exactly as
// the destructuring of its exports this replaced captured them.
const engine = { ...require('./engine') };
const { cloneRunValue, resolveUserSession } = engine;
// Not routed through engine.js's re-export list: only the dispatcher calls it.
const { execFlatten } = require('./execCollections');
const log = require('../../telemetry/log');
const { HttpError } = require('../http/errors');
const { isManagedAutomation } = require('./stageVars');
const { notifyRunEvent } = require('./runNotifications');
const { resolveRunPolicy } = require('./runPolicy');
const { runOrgFor, resolveEnteredTrigger, selectRunCopy, buildRunState, createRunVault, resolveRunIdentity } = require('./runSetup');
const { buildRunContext, recordResumeBoundary, guardTriggerPayload } = require('./runContext');
const { harnessFor } = require('./testHarness');
const { applyCallerOnly, callerOnlyUserId, refusesMissingStarter, failRunBeforeSteps } = require('./callerConnections');
const { blockDefinitionLoader, stepProvidersLoader } = require('./callerLookups');
const heartbeat = require('./runHeartbeat');
const { disabledPassThroughBranch, makeStepDispatcher } = require('./stepDispatch');
const { raceRunDag } = require('./runDeadline');
const { finalizeRun } = require('./runFinalize');

/**
 * What the run modules get instead of requiring it themselves. The lazy
 * loaders keep lazy what was lazily required inside executeAutomation.
 */
const RUN_DEPS = {
    automationStore,
    safety,
    engine,
    execFlatten,
    // The table steps load on first use: their readers and engine stay out of the run path until needed.
    execReadTable: (a, b, c, d, e) => require('./execReadTable').execReadTable(a, b, c, d, e),
    execTable: (a, b, c, d, e) => require('./execTable').execTable(a, b, c, d, e),
    execWriteTable: (a, b, c, d) => require('./execWriteTable.mts').execWriteTable(a, b, c, d),
    createTokenVault,
    defaultPersist,
    notifyRunEvent,
    clearRunCancellation,
    isCancelRequested,
    loadApprovalLifecycle: () => require('./approvalLifecycle'),
    loadRunOutcome: () => runnerPort('runOutcome'),
    loadAudience: () => require('../../auth/audience'),
    loadUserStore: () => require('../../stores/userStore'),
    loadConnectionResolution: () => require('../integrations/connectionResolution'),
    loadConnectionStore: () => require('../../stores/integrationConnectionStore'),
    // The caller pre-check and the one-time notice walk a flow with the same lookups.
    loadBlockDefinition: blockDefinitionLoader(automationStore),
    loadStepProviders: stepProvidersLoader(),
};

/**
 * Trigger kinds allowed to fall back to a trigger's PINNED SAMPLE.
 *
 * BFSF-408/409/434: you could not give a node — or a trigger — a payload to
 * test against. A manual run enters at `def.trigger.id` with `trigger.output`
 * equal to `{}` no matter what, so every `{{trigger.output.*}}` in the flow
 * stayed undefined and "test this step" was untestable. The fix is trigger
 * DATA: an author pins a sample on the trigger and builder runs enter with it.
 *
 * The gate is the TRIGGER KIND, deliberately, and it is narrow:
 *
 *   - `manual_step` is the only kind on the list. Every partial run — ▶ Execute,
 *     retry-from, and "Run up to here" — is dispatched with it
 *     (routes/automation/runs.js), and nothing else in the product uses it.
 *   - `dry_run` mode joins it, because a dry run IS a preview.
 *   - `'manual'` is NOT on the list and must never be. It is the default value
 *     of the parameter, it is what the Run button sends for a real live run,
 *     and core/tools/skillInjection.js fires a LIVE production run with it from
 *     an AI agent's skill. Putting it here would feed saved sample data to
 *     production side effects.
 *   - `form` / `webhook` / `schedule` / `app_event` are real fires with real
 *     payloads and are never seeded — a live submission must win over a pin,
 *     which it does for free because a live payload short-circuits below.
 *
 * `builderRun` was the obvious-looking flag and is the wrong one: it is
 * `dry_run || onlyStepId || fromStepId` and so excludes `untilStepId` — i.e.
 * it is FALSE for "Run up to here", the exact gesture the tickets describe.
 */
const TRIGGER_PIN_KINDS = new Set(['manual_step']);

/**
 * The payload a run enters its trigger with.
 *
 * A LIVE payload always wins: a real form submission, webhook body or event
 * carries the data the run is actually about, and a saved sample must never
 * displace it. Only when nothing arrived does a builder run fall back to the
 * trigger's pinned sample.
 *
 * Resolved into `triggerPayload` ITSELF at the top of executeAutomation, not
 * into `runState.trigger.output`, and that is the whole safety argument: the
 * run row records it, the Privacy Shield scan a hundred lines down keys off the
 * same local (so a sample is scanned, audited and can be stopped by a `block`
 * policy exactly like a webhook body), and the seeding of `runState` follows.
 * Seeding runState alone would have let sample data skip the one guard on the
 * one input to an automation that nobody in the org typed.
 */
function resolveTriggerPayload({ trigger = null, triggerPayload = null, triggerKind = 'manual', mode = 'live' } = {}) {
    if (triggerPayload != null) return triggerPayload;
    if (!TRIGGER_PIN_KINDS.has(triggerKind) && mode !== 'dry_run') return triggerPayload;
    const pin = trigger?.pinnedOutput;
    if (pin === undefined || pin === null) return triggerPayload;
    // Clone: the pin lives on the automation's definition object, and a step
    // handler mutating runState.trigger.output would otherwise edit the saved
    // definition in place.
    return cloneRunValue(pin) ?? pin;
}

const { assertOwnerMayRun } = require('./assertOwnerMayRun');

/** See runHeartbeat.acquireRunMarker (exported for the scheduler and tests). */
function acquireRunMarker(automationId, triggerKind, opts) {
    return heartbeat.acquireRunMarker(RUN_DEPS, automationId, triggerKind, opts);
}

async function executeAutomation(automation, /** @type {ExecuteOptions} */ { triggerKind = 'manual', triggerPayload = null, triggerHeaders = null, mode = 'live', handoff = null, formLease = null, eventLease = null, webhookAdmission = null, parentRunId = null, rootRunId = null, onRunCreated = null, onWebhookResponse = null, onRunFinished = null, onDryRunStep, replayState = null, seedRows = undefined, replayGaps = null, checkpoint = null, liveStepIds = null, skipUntilStepId = null, onlyStepId = null, fromStepId = null, untilStepId = null, rootStepId = null, loopVars = null, stepRecord = null, schedule = null, isTest = false, startRequestId = null, startedByUserId = null, callerAgentId = null, callerConversationId = null, lockedConnectionsMode = null, harness = null, partial = null, origin = null, pausesRequested = false, profileOverride = null, markerClaimed = false, queueClaim = null } = {}) {
    const startedAt = Date.now();
    // ── Live or working copy (handoff 5) ── decided once, here, for every
    // caller (runSetup.selectRunCopy). From this line on `automation` is the
    // copy this run executes. The run's PROFILE (automationModel/runProfile.mts)
    // is decided in the same breath and never again: the row stores it, ctx
    // carries it, the marker and the finalisation read it, and a resume passes
    // it back in (`profileOverride`), so a continuation keeps its kind and its
    // partial-run bound.
    let testRun, profile;
    ({ automation, testRun, profile } = await selectRunCopy(RUN_DEPS, automation, {
        mode, triggerKind, isTest, startedByUserId, partial, origin, harness, pausesRequested, profileOverride,
    }));
    await assertOwnerMayRun(automation, triggerKind);
    const runPolicy = resolveRunPolicy(automation.definition);
    const session = await resolveUserSession(automation.userId);
    const runOrgId = runOrgFor(automation, session);
    if (queueClaim && (queueClaim.runOrgId !== runOrgId || queueClaim.run.userId !== automation.userId
        || queueClaim.run.automationId !== automation.id || queueClaim.run.version !== automation.version)) {
        throw new HttpError(409, 'run_changed', 'The queued run is no longer available.');
    }
    // runPolicy.connections = 'caller': whose connections this run uses is
    // decided HERE, once, from the server-side starter, and stored on the run
    // row so a resume keeps it (callerConnections.js).
    const callerUserId = callerOnlyUserId(runPolicy, automation, startedByUserId, lockedConnectionsMode);
    const missingStarter = refusesMissingStarter(runPolicy, triggerKind, startedByUserId, lockedConnectionsMode);


    const effectiveMode = mode;

    // ── The trigger's pinned sample (BFSF-408/409/434) ────────────────────
    // Resolved HERE — before createRun, before runState, before the Privacy
    // Shield scan — so every one of those sees the same payload. See
    // resolveTriggerPayload for why this is not done at the runState line, and
    // TRIGGER_PIN_KINDS for why the gate is the trigger kind and not
    // `builderRun`.
    const enteredTrigger = resolveEnteredTrigger(automation.definition, rootStepId);
    if (triggerKind === 'app_event' && !await runnerPort('triggerBus').acceptsDelivery({
        userId: automation.userId, organizationId: runOrgId, session,
        trigger: enteredTrigger, rootStepId, payload: triggerPayload,
    })) {
        throw new HttpError(409, 'automation_event_unavailable', 'The automation owner can no longer use this event.');
    }
    triggerPayload = resolveTriggerPayload({ trigger: enteredTrigger, triggerPayload, triggerKind, mode: effectiveMode });

    // A serial event reserves its running slot in the transaction accepting
    // the event. A competing trigger cannot make an admitted event time out
    // waiting for its slot. Explicitly parallel runs use the ordinary path.
    const eventMarker = eventLease && runPolicy.concurrency !== 'parallel'
        ? `${engine.INSTANCE_ID}:event:${eventLease.claimId}:${eventLease.id}` : null;

    const capacity = profile.holdsMarker && effectiveMode === 'live' && !testRun ? runPolicy.maxConcurrentRuns : undefined;
    const wait = handoff?.kind === 'time' || handoff?.kind === 'callback' ? handoff : null;
    const queueMarker = !testRun && profile.kind === 'production' && (wait || webhookAdmission || eventLease)
        ? eventMarker || require('node:crypto').randomUUID() : null;
    const run = queueClaim ? { ...queueClaim.run, queueAttempt: queueClaim.attempt } : await automationStore.createRun({
        ...(queueMarker ? { queueInput: {
            marker: queueMarker, runOrgId, headers: triggerHeaders, stepId: wait?.stepId ?? null,
            decision: wait ? replayState?.[wait.stepId]?.output : null,
        } } : {}),
        automationId: automation.id,
        version: automation.version,
        userId: automation.userId,
        triggerKind,
        triggerPayload,
        mode: effectiveMode,
        parentRunId,
        rootRunId,
        // Which trigger node the run entered through — what a resume after a
        // pause needs to re-enter the same root (resume.js).
        rootStepId: enteredTrigger?.id ?? null,
        // The Runs filter reads is_test: every run that is not production.
        isTest: testRun || profile.kind !== 'production',
        startRequestId,
        startedByUserId,
        callerAgentId,
        callerConversationId,
        connectionsMode: callerUserId ? 'caller' : null,
        runProfile: partial?.layerScope ? { ...profile, layerScope: partial.layerScope } : profile,
        ...(capacity ? { capacity } : {}),
        ...(handoff ? { handoff } : {}),
        ...(formLease ? { formLease } : {}),
        ...(eventLease ? { eventLease: { ...eventLease, marker: eventMarker } } : {}),
        ...(webhookAdmission ? { webhookAdmission } : {}),
    });
    if (!run) throw new HttpError(409, 'run_changed', 'This wait has ended or the automation changed. Reload the run.');

    await heartbeat.announceRun(run, onRunCreated);

    const emitLifecycle = heartbeat.makeLifecycleEmitter({ run, automation, effectiveMode, startedByUserId });

    // Register a cancellation controller for this run. The cancel endpoint
    // sets cancel_requested=TRUE in the DB and aborts this controller so
    // both in-process and cross-process cancellations are honoured.
    const cancelController = registerRunCancellation(run.id);
    const cancelSignal = cancelController.signal;

    // A resume continues alongside the run that holds the marker.
    const isResume = !!skipUntilStepId;
    // Only a run whose profile holds the marker claims it (production): a test,
    // partial or dry run runs alongside a live one and never owns it (RM-12).
    // The scheduler's tick claimed this row (and its due slot) for this run.
    const scheduleClaimed = markerClaimed && triggerKind === 'schedule';
    const token = scheduleClaimed ? automation.runningInstanceId : queueClaim?.marker || queueMarker || eventMarker || `${engine.INSTANCE_ID}:${run.id}`;
    let ownership;
    try {
        ownership = await heartbeat.claimRunMarker(RUN_DEPS, {
            automation, run, runPolicy, triggerKind, effectiveMode, isResume, startedAt, emitLifecycle,
            holdsMarker: profile.holdsMarker, markerClaimed: scheduleClaimed || !!eventMarker, token, signal: cancelSignal,
        });
    } catch (e) {
        log.error(`[AutomationRunner] Could not acquire run claim for ${automation.id}: ${/** @type {Error} */ (e).message}`);
        return failRunBeforeSteps(RUN_DEPS, {
            error: { message: 'Could not reserve this automation. No steps ran. Please try again.', errorClass: 'run_claim_failed' },
            run, heartbeatTimer: null, startedAt, automation, claim: null, emitLifecycle, expectedStatus: 'queued',
        });
    }
    if (ownership.skipped) return ownership.row;
    // Only extra schedules have a schedule row of their own. A primary
    // slot is still passed to the trigger for its original scheduled time.
    const claim = ownership.ownsMarker ? { token, scheduled: scheduleClaimed, schedule: schedule?.id ? schedule : null, rootStepId } : null;
    const touchRunMarker = heartbeat.makeRunMarkerToucher(RUN_DEPS, { claim, automation, cancelController });
    let heartbeatTimer = null;
    let expectedStatus = 'queued';
    let runState, tokenVault, ctx;
    try {
        const entry = await heartbeat.beginRun(RUN_DEPS, {
            automation, run, triggerKind, effectiveMode, startedAt, emitLifecycle, claim, signal: cancelSignal, capacity, isResume, touchRunMarker,
        });
        if (!entry.started) return entry.row;
        expectedStatus = 'running';
        // A suspended account must not start work after a long queue wait.
        if (Date.now() - startedAt >= 1000) await assertOwnerMayRun(automation, triggerKind);
        emitLifecycle('run.started', {
            triggerKind, mode: effectiveMode, title: automation.title || null,
            kind: automation.kind || 'automation', version: automation.version,
        });
        heartbeatTimer = heartbeat.startHeartbeat(RUN_DEPS, { effectiveMode, emitLifecycle, run, touchRunMarker });
        runState = await buildRunState(RUN_DEPS, { enteredTrigger, triggerKind, triggerPayload, triggerHeaders,
            schedule: checkpoint ? checkpoint.schedule : schedule,
            startedAt: checkpoint ? Date.parse(checkpoint.firedAt) : startedAt,
            replayState, automation, loopVars });
        tokenVault = await createRunVault(RUN_DEPS, { parentRunId, run, runOrgId, automation, effectiveMode });
        const identity = await resolveRunIdentity(RUN_DEPS, automation);
        ctx = buildRunContext({
            automation, runOrgId, isResume, session, run, tokenVault, runPolicy, stepRecord,
            effectiveMode, onlyStepId, fromStepId, emitLifecycle, enteredTrigger, identity, profile,
        });

        // runPolicy.connections = 'caller': the starter's own connections, or no run.
        const callerGate = await applyCallerOnly(RUN_DEPS, {
            callerUserId, missingStarter, automation, runOrgId, effectiveMode, locked: !!lockedConnectionsMode,
            failCtx: { run, heartbeatTimer, startedAt, automation, claim, emitLifecycle },
        });
        if (callerGate.failedRow) return callerGate.failedRow;
        if (callerGate.identity) {
            ctx.callerOnly = callerGate.identity;
            // The owner's session no longer describes this run's connections.
            const cs = callerGate.identity.session;
            ctx.nextcloudUrl = cs?.connectorNcBaseUrl || cs?.nextcloudUrl || null;
        } else {
            ctx.callerOnly = null;
        }
        ctx.startedByUserId = startedByUserId || null;
        ctx.onWebhookResponse = onWebhookResponse;
        // A form page due right after an approval waits longer.
        ctx.resumedFromStepId = skipUntilStepId || null;
        // Test harness (golden replay, form scenario): dry runs only, null otherwise.
        ctx.testHarness = harnessFor(effectiveMode, harness);

        await recordResumeBoundary(RUN_DEPS, { skipUntilStepId, replayState, effectiveMode, automation, run, runState, ctx });
        await guardTriggerPayload(RUN_DEPS, { triggerPayload, triggerKind, ctx, runState, effectiveMode });
    } catch (e) {
        const error = /** @type {Error & { errorClass?: string, guardrailBlocked?: boolean }} */ (e);
        const blocked = error.guardrailBlocked === true;
        if (!blocked) log.error(`[AutomationRunner] run ${run.id} of automation ${automation.id} failed during setup: ${error.message}`);
        const failed = await failRunBeforeSteps(RUN_DEPS, {
            error: { message: error.message || String(e), errorClass: blocked ? 'guardrail_blocked' : error.errorClass || 'run_setup_failed' },
            run, heartbeatTimer, startedAt, automation, claim, emitLifecycle, expectedStatus,
        });
        if (blocked) return failed;
        throw e;
    }

    const dispatchStep = makeStepDispatcher(RUN_DEPS, { run, cancelSignal, runPolicy, onDryRunStep: effectiveMode === 'dry_run' ? onDryRunStep : undefined });
    const outcome = await raceRunDag(RUN_DEPS, {
        automation, ctx, runState, effectiveMode, dispatchStep, runPolicy, run,
        cancelController, cancelSignal, heartbeatTimer, touchRunMarker,
        skipUntilStepId, onlyStepId, fromStepId, untilStepId, rootStepId, replayGaps, checkpoint, liveStepIds,
    });

    return finalizeRun(RUN_DEPS, {
        seedRows: checkpoint?.seedRows ?? seedRows,
        automation, run, ctx, runState, tokenVault, startedAt, firstRunNeedsConfirm: false, outcome,
        claim, triggerKind, effectiveMode, testRun, onRunFinished, emitLifecycle,
    });
}

module.exports = { runOrgFor, isManagedAutomation, disabledPassThroughBranch, resolveEnteredTrigger, resolveTriggerPayload, buildTriggerState, acquireRunMarker, executeAutomation };

/**
 * @typedef {{
 *   triggerKind?: string,
 *   triggerPayload?: unknown,
 *   triggerHeaders?: Record<string, string> | null,
 *   mode?: string,
 *   confirmFirstRun?: boolean,
 *   webhookAdmission?: import('../../usecases/automation/webhookReceive.mts').WebhookAdmission | null,
 *   eventLease?: import('../../stores/automationStore/eventDeliveries').DeliveryLease | null,
 *   formLease?: import('../../stores/automationStore/queuedForm.mts').FormLease | null,
 *   handoff?: import('../../stores/automationStore/runHandoff').Handoff | null,
 *   parentRunId?: string | null,
 *   rootRunId?: string | null,
 *   onWebhookResponse?: import('./webhookResponse.mts').ReplyToSender | null,
 *   onRunCreated?: ((run: Record<string, any>) => unknown) | null,
 *   onDryRunStep?: (stepId: string) => void,
 *   onRunFinished?: ((row: Record<string, any>) => unknown) | null,
 *   replayState?: Record<string, any> | null,
 *   seedRows?: import('./walkCheckpoint.mts').SeedRow[],
 *   replayGaps?: Map<string, number | null> | null,
 *   checkpoint?: import('./walkCheckpoint.mts').WalkCheckpoint | null,
 *   liveStepIds?: string[] | null,
 *   skipUntilStepId?: string | null,
 *   onlyStepId?: string | null,
 *   fromStepId?: string | null,
 *   untilStepId?: string | null,
 *   rootStepId?: string | null,
 *   loopVars?: Record<string, unknown> | null,
 *   stepRecord?: { prefix: string, parentStepId: string | null, suppress: boolean } | null,
 *   schedule?: Record<string, any> | null,
 *   isTest?: boolean,
 *   startedByUserId?: string | null,
 *   startRequestId?: string | null,
 *   callerAgentId?: string | null,
 *   callerConversationId?: string | null,
 *   lockedConnectionsMode?: string | null,
 *   harness?: Parameters<typeof harnessFor>[1],
 *   partial?: import('../automationModel/runProfile.mts').PartialScope | null,
 *   origin?: string | null,
 *   pausesRequested?: boolean,
 *   profileOverride?: import('../automationModel/runProfile.mts').RunProfile | null,
 *   queueClaim?: import('../../stores/automationStore/queueRecovery').QueueClaim | null,
 *   markerClaimed?: boolean,
 * }} ExecuteOptions
 */
