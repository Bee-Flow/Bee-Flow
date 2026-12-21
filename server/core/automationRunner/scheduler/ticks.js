// @typecheck
/**
 * The runner's periodic ticks and the boot/drain lifecycle that mounts them
 * (extracted verbatim from automationRunner.js).
 *
 *   - 5s: recover waiting app events on this pod.
 *   - 60s: schedule trigger pickup (next_run_at <= NOW()), Talk auto-record.
 *   - 30s: app-event subscription renewal + polling.
 *   - 120s: Google Meet auto-import discovery + ingest.
 *   - hourly: run-history retention and the reapers that ride that tick.
 *
 * start() mounts them all; stop() drains for SIGTERM and isStopping() is what
 * keeps a tick racing the drain from claiming new work.
 */

const automationStore = require('../../../stores/automationStore');
const holidays = require('../../scheduling/holidays');
const { holidaySkipFor } = require('./holidaySkip');
// What the ticks drive in automation/ and jobs/ (both above core) and in
// meeting notes (core/meetingNotes/runnerPorts.js): see ../featurePorts.js.
const { runnerPort } = require('../featurePorts');
// Google Meet auto-import: discovery under a NAMED lock (one pod per tick),
// then the ingest worker on every pod.
const { processGmeetAutoImport } = require('./gmeetImportTick');
const { ACTIVE_RUNS } = require('../cancellation');
const {
    RUNNER_INTERVAL_MS, POLLING_INTERVAL_MS, REAPER_INTERVAL_MS, RETENTION_INTERVAL_MS, MAX_CONCURRENT,
} = require('../shared');
// Stable per-process token identifying which runner instance claimed a row.
const { INSTANCE_ID } = require('../engine');
const { executeAutomation } = require('../execution');
const { randomUUID } = require('node:crypto');
const { makeSchedulePool } = require('./claimedBatches');
const { releaseMarker } = require('../runFinalizeEffects');
const { notifyRunEvent } = require('../runNotifications');
const { reapStuckAutomations } = require('./reapers');
const log = require('../../../telemetry/log');

// ── Schedule tick ───────────────────────────────────────

/**
 * May this owner's schedules still fire? Only for an account that exists and
 * is plainly active (auth/accountStatusGate.isActiveAccount, the rule a
 * bearer credential is held to): a routine keeps acting with its owner's
 * standing, so a suspended or removed owner's routines stop with them. Then
 * the organisation's entitlement, as before. A lookup failure is a refusal.
 * @param {import('../ownerGate.mts').OwnerRef} a
 */
async function ownerMayRun(a) {
    const { isStagePrincipal } = require('../../../shared/stagePrincipal.mts');
    const selected = isStagePrincipal(a.userId) ? { ...a, definition: a.liveDefinition } : a;
    return await require('../ownerGate.mts').ownerRefusal(selected) === null;
}

/** Does this claimed row's LIVE schedule (primary, or one extra trigger) skip holidays? */
function skipsHolidays(a, triggerStepId) {
    const { definition } = require('../definitionForRun').definitionForRun(a, { mode: 'live', triggerKind: 'schedule' });
    return holidays.scheduleSkipsHolidays(definition, triggerStepId);
}

/**
 * A fresh token per acquisition prevents a late completion on this same
 * process from releasing a successor. Only rows with an available slot
 * are claimed. Both queries use SKIP LOCKED across processes.
 */
async function claimSchedules(secondary, free, deferred) {
    const token = `${INSTANCE_ID}:${randomUUID()}`;
    if (secondary) {
        if (typeof automationStore.claimDueSchedules !== 'function') return [];
        return await automationStore.claimDueSchedules(token, free, deferred) || [];
    }
    const rows = await automationStore.claimDueAutomations(token, free, deferred);
    return rows.map(automation => ({ automation, schedule: null }));
}

function scheduleSlot(a, s) {
    if (s) return { id: s.id, cron: s.cron, tz: s.tz, scheduledFor: s.nextRunAt };
    return { cron: a.scheduleCron, tz: a.scheduleTz, scheduledFor: a.nextRunAt };
}

async function skipSlot(a, slot, skip, triggerStepId) {
    let nextRunAt = null;
    if (skip) {
        nextRunAt = skip.nextRunAt;
        log.info(`[AutomationRunner] Skipping ${a.id} on ${skip.holiday.date} (${skip.holiday.key})`);
    } else {
        log.info(`[AutomationRunner] Skipping ${a.id} — owner may no longer run it`);
        try {
            nextRunAt = holidays.nextScheduledRunAt(slot.cron, slot.tz, Date.now(), { skipHolidays: skipsHolidays(a, triggerStepId) });
        } catch (e) { bestEffort('core/automationRunner/scheduler/ticks:skip', e); }
    }
    await automationStore.releaseAutomation(a.id, a.runningInstanceId, {
        lastStatus: 'pending', slot: { ...slot, nextRunAt, skipped: true },
    });
}

/** Run or skip a single slot. The running marker and its slot move together. */
async function dispatchSchedule({ automation: a, schedule: s }, defer) {
    const token = a.runningInstanceId;
    const slot = scheduleSlot(a, s);
    const triggerStepId = s?.triggerStepId || null;
    let allowed;
    try {
        allowed = !stopping && await ownerMayRun(a);
    } catch (e) {
        // No reliable answer. Leave the slot due for a later tick. The
        // claim query defers this row so a failing lookup cannot spin.
        defer(a.id);
        await automationStore.releaseAutomation(a.id, token, { lastStatus: 'pending' });
        throw e;
    }
    if (stopping) {
        await automationStore.releaseAutomation(a.id, token, { lastStatus: 'pending' });
        return;
    }
    const skip = allowed && holidaySkipFor(a, { ...slot, triggerStepId });
    if (!allowed || skip) return skipSlot(a, slot, skip, triggerStepId);
    try {
        await executeAutomation(a, {
            triggerKind: 'schedule', triggerPayload: { now: new Date().toISOString() },
            schedule: slot, ...(s ? { rootStepId: triggerStepId } : {}),
            markerClaimed: true,
        });
    } catch (e) {
        // Execution rechecks the owner after selecting the published copy.
        // An unavailable check at that point must also leave this slot due.
        if (e?.code === 'automation_owner_unavailable') {
            defer(a.id);
            await automationStore.releaseAutomation(a.id, token, { lastStatus: 'pending' });
            throw e;
        }
        // Before a run row exists the regular cleanup cannot help. This
        // fenced write is a no-op if the runner has already retired it.
        await releaseMarker({ automationStore, notifyRunEvent }, {
            automation: a, claim: { token, scheduled: true, schedule: s ? slot : null, rootStepId: triggerStepId },
            runStatus: 'error', finishedAt: new Date().toISOString(),
        });
        throw e;
    }
}

const schedulePool = makeSchedulePool({
    concurrency: MAX_CONCURRENT, isStopping, claim: claimSchedules, execute: dispatchSchedule,
    report: (e) => log.error('[AutomationRunner] Schedule dispatch failed:', e instanceof Error ? e.message : String(e)),
});

async function processDueAutomations({ waitForRuns = true } = {}) {
    if (stopping) return;
    await schedulePool.fill({ waitForRuns });
    try {
        await runnerPort('evolution').evaluateCanaries();
    } catch (e) {
        log.error('[AutomationRunner] evaluateCanaries error:', e.message);
    }
}

const {
    processPollingAndRenewals,
    processRunRetention,
    processPrivacyRetention,
    processQueuedFormWork, recoverEvents,
    processNotificationDigest,
    NOTIFICATION_DIGEST_INTERVAL_MS,
} = require('./passes');

// ── Boot ────────────────────────────────────────────────

let started = false;
let stopping = false;
const _tickHandles = [];

/**
 * setInterval + an async function is a pile-up waiting for a slow dependency:
 * the timer does not wait for the previous invocation, so if one tick outlasts
 * its period the next starts on top of it, and so on, without bound.
 *
 * That stopped being theoretical when the approval sweep gained an outbound
 * leg: reapStuckAutomations now polls Nextcloud for Talk reactions, up to 200
 * cards sequentially (automation/approvalReactionIngest.js). Against a slow or
 * unreachable Nextcloud one 60-second tick can run for an hour, and a fresh one
 * would have started every minute behind it — each holding its own DB client
 * and its own socket queue.
 *
 * Skipping is the right answer for every tick here: they are all reapers,
 * pollers and sweeps that re-read their work from the database, so a skipped
 * tick loses nothing — the next one picks the same rows up.
 */
// Runtime module gate. The boot-time checks in boot/startupTasks.js read the
// deploy-time catalog flag and decide whether to START these ticks at all;
// this one re-checks the runtime row every tick, so removing Automations or
// Meeting Notes from the admin Modules panel actually stops the work instead
// of only hiding its routes. TTL-cached, and fails open.
const { moduleGatedTick } = require('../../../modules');
const { bestEffort } = require('../../../utils/bestEffort');

function nonOverlapping(fn, name) {
    let inFlight = false;
    let skipped = 0;
    return async function guardedTick(...args) {
        if (inFlight) {
            skipped += 1;
            // Log on the powers of two so a persistent stall is visible without
            // a slow dependency also becoming a log flood.
            if ((skipped & (skipped - 1)) === 0) {
                log.warn(`[AutomationRunner] ${name} still running — skipped ${skipped} tick(s)`);
            }
            return undefined;
        }
        inFlight = true;
        skipped = 0;
        try {
            return await fn(...args);
        } finally {
            inFlight = false;
        }
    };
}

async function start() {
    if (started) return;
    // Three gates, three lifetimes — don't confuse them. boot/startupTasks.js
    // decides whether we mount anything at all from the DEPLOY-TIME catalog
    // flag (isModuleAvailable), read once at boot and never again.
    // moduleGatedTick re-reads the RUNTIME module row on every invocation, so
    // an admin switching Automations off in the Modules panel stops the work
    // on a pod that is already running. Per-org gating is a third thing again,
    // enforced inside processDueAutomations() via the 'automations' beta —
    // orgs without it have their due rows skipped and released each tick.
    //
    // Each tick is wrapped ONCE, into a local, and that same reference is what
    // both the interval and the boot kickoff below get. Wrapping a second time
    // for the kickoff would be worse than useless: nonOverlapping() closes over
    // its own `inFlight` flag, so a separately-wrapped kickoff would happily
    // run on top of the interval it is supposed to be serialised with.
    started = true;
    const dueTick = nonOverlapping(moduleGatedTick('automation', () => processDueAutomations({ waitForRuns: false }), 'processDueAutomations'), 'processDueAutomations');
    const pollingTick = nonOverlapping(moduleGatedTick('automation', processPollingAndRenewals, 'processPollingAndRenewals'), 'processPollingAndRenewals');
    const reapTick = nonOverlapping(moduleGatedTick('automation', reapStuckAutomations, 'reapStuckAutomations'), 'reapStuckAutomations');
    // The meeting-notes passes (Talk, Google Meet, Teams, the transcription
    // reaper) start from their own boot phase: core/meetingNotes/backgroundTicks.mts.
    const retentionTick = nonOverlapping(moduleGatedTick('automation', processRunRetention, 'processRunRetention'), 'processRunRetention');
    const privacyRetentionTick = nonOverlapping(processPrivacyRetention, 'processPrivacyRetention');
    const digestTick = nonOverlapping(moduleGatedTick('automation', processNotificationDigest, 'processNotificationDigest'), 'processNotificationDigest');
    const queueTick = nonOverlapping(moduleGatedTick('automation', processQueuedFormWork, 'processQueuedFormWork'), 'processQueuedFormWork');
    const waitsTick = nonOverlapping(moduleGatedTick('automation', () => require('../waitRecovery').processDueWaits(), 'processDueWaits'), 'processDueWaits');
    const eventTick = nonOverlapping(moduleGatedTick('automation', recoverEvents, 'recoverEvents'), 'recoverEvents');
    const recoveryMs = require('../../../utils/envNumber.mts').envInt('AUTOMATION_EVENT_RECOVERY_MS', 5_000, { min: 1_000, max: 60_000 });
    _tickHandles.push(setInterval(dueTick, RUNNER_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(pollingTick, POLLING_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(reapTick, REAPER_INTERVAL_MS).unref());
    // §WS3.1 — run-history retention. Hourly is plenty (it batch-drains a
    // platform-wide age window); the job no-ops when retention is disabled.
    _tickHandles.push(setInterval(retentionTick, RETENTION_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(privacyRetentionTick, RETENTION_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(digestTick, NOTIFICATION_DIGEST_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(queueTick, REAPER_INTERVAL_MS).unref());
    _tickHandles.push(setInterval(eventTick, recoveryMs).unref());
    _tickHandles.push(setInterval(waitsTick, 10_000).unref());
    // Boot kickoffs. The first interval fire is a whole period away, and for
    // retention that period is an HOUR — longer than plenty of pods live, so
    // this timeout is the only retention pass a short-lived replica ever runs.
    // They deliberately reuse the wrappers above rather than calling the raw
    // functions: an ungated burst here is exactly the bug that let a pod whose
    // Automations module was switched OFF still execute due automations once
    // per restart and — worse — run the retention pass, which DELETEs for
    // real (run history, orphan form uploads, expired generated files,
    // expired form sessions).
    //
    // Their handles go into _tickHandles too, so a SIGTERM inside the first
    // minute cancels the pending sweep instead of racing it. stop() needs no
    // special case for them: Node's clearInterval IS clearTimeout.
    for (const [fn, delay] of /** @type {Array<[() => any, number]>} */ ([[dueTick, 10_000], [reapTick, 15_000], [queueTick, 20_000], [retentionTick, 60_000], [privacyRetentionTick, 90_000]])) {
        const t = setTimeout(fn, delay);
        t.unref?.();
        _tickHandles.push(t);
    }
    log.info(`[AutomationRunner] started (instance=${INSTANCE_ID}, 60s schedule, 30s polling, 60s reaper, ${Math.round(RETENTION_INTERVAL_MS / 60000)}m retention)`);
}

/**
 * Graceful drain for shutdown (SIGTERM/SIGINT). Stops the schedule/poll ticks
 * so no NEW runs are claimed, then waits (bounded) for in-flight runs to
 * finish. Without this, a deploy kills mid-run executions: the run row stays
 * 'running' (later reaped) and — worse — a side-effecting step that already
 * fired may run AGAIN when the row is re-claimed after restart. Returns the
 * number of runs still in flight when the timeout elapsed (0 = clean drain).
 */
async function stop({ timeoutMs = 25_000 } = {}) {
    if (stopping) return ACTIVE_RUNS.size;
    stopping = true;
    for (const h of _tickHandles) { try { clearInterval(h); } catch (err) { bestEffort('core/automationRunner/scheduler/ticks:stop', err); /* noop */ } }
    _tickHandles.length = 0;
    // Form submissions still waiting in this pod's queue: start no more of
    // them, and hand them back so another pod runs them now rather than after
    // their lease lapses. The one already running is an ACTIVE_RUN below.
    try {
        await runnerPort('formQueue').stop();
    } catch (e) {
        log.warn('[AutomationRunner] form-queue hand-back failed:', e.message);
    }
    let pendingEvents = () => 0;
    try {
        const queue = runnerPort('eventQueue');
        await queue.stop();
        pendingEvents = queue.active;
    } catch { log.warn('[AutomationRunner] event lease release failed'); }
    const deadline = Date.now() + Math.max(0, timeoutMs);
    // A scheduled run may still be checking its owner or writing its
    // terminal status, outside ACTIVE_RUNS. It counts until that finishes.
    const outstanding = () => Math.max(ACTIVE_RUNS.size, schedulePool.active, pendingEvents());
    while (outstanding() > 0 && Date.now() < deadline) {
        log.info(`[AutomationRunner] draining — ${outstanding()} run(s) still in flight…`);
        await new Promise(r => setTimeout(r, 500));
    }
    if (outstanding() > 0) {
        log.warn(`[AutomationRunner] drain timeout — ${outstanding()} run(s) still running; the stale-run reaper will recover them.`);
    } else {
        log.info('[AutomationRunner] drained cleanly (no in-flight runs).');
    }
    // Egress rows are written detached (core/integrationLogging.js) so a step
    // never waits on monitoring — flush the stragglers before the process goes.
    try {
        await require('../../integrations/integrationLogging').flushEgressLogs();
    } catch (err) { bestEffort('core/automationRunner/scheduler/ticks:stop#2', err); /* best-effort */ }
    started = false;
    return outstanding();
}

// New runs must not start once a drain has begun — otherwise a poll/dispatch
// racing the SIGTERM could claim work we're trying to wind down.
function isStopping() { return stopping; }

module.exports = { start, stop, isStopping, processDueAutomations, processGmeetAutoImport, processQueuedFormWork };
