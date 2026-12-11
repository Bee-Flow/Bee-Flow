// @typecheck strict
/**
 * Cowork Runner — the scheduler tick for cowork schedules.
 *
 * Deliberately thin. All it owns is "which schedules are due and how many run
 * at once"; the execution itself is `aiTaskRunner.executeTask` with
 * `store: coworkStore` injected, so cowork inherits the tool loop, agent
 * dispatch, credential refresh, outcome recovery and notifications rather than
 * growing a second, subtly-different copy of them.
 *
 * A 60s tick — anything finer just burns queries, since the finest schedule
 * the UI can express is hourly. It is the only scheduler of these runs: the
 * old ai_tasks table moved here and has no tick of its own any more.
 */

const coworkStore = require('../../stores/coworkStore');
const { executeTask, failRun } = require('../aiTaskRunner');
const { claimAttempt, closeHeldRow } = require('./runClaim.mts');
const log = require('../../telemetry/log');
const { bestEffort, fallback } = require('../../utils/bestEffort');
const { runMaxMs } = require('./runDeadline.mts');
const { isRepeating } = require('./runShared.mts');
const { RunCodeError } = require('./runCodes.mts');
const { withHeartbeat } = require('./runHeartbeat.mts');
const { heldForSetup, briefWithRecipients } = require('./taskSetup.mts');

const RUNNER_INTERVAL_MS = 60_000;
const MAX_CONCURRENT = 5;

/**
 * A run the organisation's policy stopped: a row of its own that fails with the reason, so the schedule moves on and
 * the owner sees why. A mail run already holds its row (`runId`).
 * @param {Parameters<typeof executeTask>[0]} task
 * @param {string} reason
 * @param {{ manual: boolean, due: boolean, runId: string | null, quiet?: boolean, code?: import('./runCodes.mts').RunCode }} opts
 */
async function refuseTask(task, reason, { manual, due, runId, quiet = false, code = 'policy' }) {
    // A run that holds its own row (a mail, an event, a follow-up) is not the item's moment: refusing it neither moves
    // the clock nor switches a one-off item off. Already told this month: its row closes without a second notice.
    if (runId && quiet) return coworkStore.markError(task.id, reason, { runId, outcome: { kind: code } });
    const attempt = await claimAttempt(coworkStore, task, { manual, due, runId });
    // failRun is untyped JavaScript; this is the shape its `close` option takes.
    const fail = /** @type {(t: typeof task, e: Error, o: { manual: boolean, store: typeof coworkStore, close: { runId: string | null } }) => Promise<unknown>} */ (/** @type {unknown} */ (failRun));
    if (attempt) await fail(task, new RunCodeError(code, reason), { manual: manual || !!runId, store: coworkStore, close: { runId: attempt.runId } });
}

/**
 * @typedef {{ policyOf?: (userId: string) => Promise<import('../entitlements/coworkPolicy.mts').CoworkPolicy>, scopeRefusal?: (task: Parameters<typeof executeTask>[0], manual: boolean) => Promise<string | null>, budgetRefusal?: (task: Parameters<typeof executeTask>[0]) => Promise<string | null>, orgRefusal?: (task: Parameters<typeof executeTask>[0], budget: number | null) => Promise<{ reason: string, quiet: boolean } | null>, executeTask?: typeof executeTask }} StartDeps
 */

/**
 * What stops this start, in order: the organisation's policy (read-only, unreadable), the owner's choice not to let
 * work run on their data without them (zero-knowledge, ./scopeRefusal below), its monthly budget and subscription
 * limits (./orgBudget.mts, told once and then quiet), the item's own budget (./runBudget.mts, at which the item pauses
 * itself).
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {StartDeps} deps
 * @param {boolean} [manual] the owner pressed Run now: their own key counts
 * @returns {Promise<{ ownerPolicy: import('../entitlements/coworkPolicy.mts').CoworkPolicy, refusal: string | null, quiet: boolean, code: import('./runCodes.mts').RunCode }>}
 */
async function startRefusal(schedule, deps, manual = false) {
    const policy = require('../entitlements/coworkPolicy.mts');
    const ownerPolicy = await (deps.policyOf || policy.policyOfOwner)(schedule.userId);
    const policyRefusal = policy.runRefusalOf(ownerPolicy);
    if (policyRefusal) return { ownerPolicy, refusal: policyRefusal, quiet: false, code: 'policy' };
    const scopeRefusal = await (deps.scopeRefusal || ownerScopeRefusal)(schedule, manual);
    if (scopeRefusal) return { ownerPolicy, refusal: scopeRefusal, quiet: false, code: 'policy' };
    const org = await (deps.orgRefusal || require('./orgBudget.mts').orgBudgetRefusal)(schedule, ownerPolicy.monthlyBudget ?? null);
    if (org) return { ownerPolicy, refusal: org.reason, quiet: org.quiet, code: 'budget' };
    return { ownerPolicy, refusal: await (deps.budgetRefusal || require('./runBudget.mts').budgetRefusal)(schedule), quiet: false, code: 'budget' };
}

/**
 * Zero-knowledge encryption: a run reads its owner's data (mail, documents, knowledge), so it starts without them only
 * when they allowed automations on their own data (security/automationsGate.mts). The refusal says so; null lets it go.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {boolean} manual
 * @returns {Promise<string | null>}
 */
async function ownerScopeRefusal(schedule, manual) {
    const { userAutomationsOff } = require('../../security/automationsGate.mts');
    const off = await userAutomationsOff(String(schedule.userId), { memberMayAsk: manual });
    return off ? off.message : null;
}

/**
 * Say that a run ended (./runEnded.mts): the items that start after this one hear it (./afterCowork.mts). The run is the
 * row its lease claimed: the item's newest row may be another run of it. A run whose row was taken from it says nothing;
 * one without a row (a store that keeps none) names the item's newest.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {{ runId: string | null, takenOver: boolean }} held
 */
async function announceEnd(schedule, held) {
    if (held.takenOver) return;
    const starts = require('../../stores/coworkStarts.mts').coworkStarts();
    const ended = held.runId ?? await starts.latestRunId(schedule.id).catch((/** @type {unknown} */ e) => fallback('core/cowork/coworkRunner:latestRunId', e, null));
    require('./runEnded.mts').runEnded(schedule, ended);
}

/**
 * A task that waits for its owner (its steps are not set up or not approved, and they did not say the AI may do it,
 * ./taskSetup.mts) does not start by itself. A repeating one moves on to its next moment, so it stays truthful about
 * when it would run; a one-off keeps its moment (the tick does not read it, stores/coworkStore.js getDueSchedules);
 * a run that holds its own row (an event, a follow-up) closes with the reason, quietly.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {{ due: boolean, runId: string | null }} how
 */
async function holdForSetup(schedule, { due, runId }) {
    if (runId) return coworkStore.markError(schedule.id, 'This task waits for its owner: its steps are not approved yet.', { runId });
    if (due && isRepeating(schedule)) return coworkStore.advanceSchedule(schedule.id, schedule.nextRunAt, schedule.repeatInterval, schedule.daysOfWeek);
    return null;
}

/**
 * Run one schedule now. `manual` leaves next_run_at alone. `due` is the tick's
 * own: the run is for a moment that was due when the tick read it, and the
 * claim then requires that it still is (two replicas read the same due row).
 * `trigger`: a run a new mail started (./mailTriggerRun.mts) or a review's
 * follow-up, which holds its row. Every start goes through here, so the
 * organisation's policy and budgets are asked first (./startRefusal above).
 * `claimed`: the row Run now opened before it answered (`runNow`). A refusal the owner already heard this month lets a due moment move on
 * without a failed run.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {{ manual?: boolean, due?: boolean, trigger?: any, claimed?: string | null }} [opts]
 * @param {StartDeps} [deps]
 */
async function executeCowork(schedule, { manual = false, due = false, trigger = null, claimed = null } = {}, deps = {}) {
    if (!manual && heldForSetup(schedule)) return holdForSetup(schedule, { due, runId: runIdOf(trigger) });
    return startCowork(schedule, { manual, due, trigger, claimed }, deps);
}

/** The row a start holds for itself (an event, a follow-up), or null. @param {{ runId?: string | null } | null} trigger */
const runIdOf = (trigger) => trigger?.runId ?? null;

/**
 * The task as a run reads it: with the apps it may use while nobody watches (./runApps.mts), so no runner reads the
 * policy again, and with who its owner chose to send to as the last line of what the AI reads (./taskSetup.mts).
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {import('../entitlements/coworkPolicy.mts').CoworkPolicy} ownerPolicy
 */
function taskOfRun(schedule, ownerPolicy) {
    const task = { ...schedule, unattendedApps: ownerPolicy.unattendedApps };
    return typeof schedule.prompt === 'string' ? { ...task, prompt: briefWithRecipients(schedule.prompt, schedule.setup) } : task;
}

/**
 * Start a schedule that does not wait for its owner: the policy and the budgets first, then the run.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {{ manual: boolean, due: boolean, trigger: any, claimed: string | null }} how
 * @param {StartDeps} deps
 */
async function startCowork(schedule, { manual, due, trigger, claimed }, deps) {
    const { ownerPolicy, refusal, quiet, code } = await startRefusal(schedule, deps, manual).catch((/** @type {unknown} */ err) => closeOnThrow(schedule, runIdOf(trigger), err));
    const silent = quiet && due && !trigger && isRepeating(schedule);
    if (silent) return coworkStore.advanceSchedule(schedule.id, schedule.nextRunAt, schedule.repeatInterval, schedule.daysOfWeek);
    if (refusal) return refuseTask(schedule, refusal, { manual, due, runId: runIdOf(trigger) ?? claimed, quiet, code });
    const held = await withHeartbeat(schedule.id, async (lease) => {
        await (deps.executeTask || executeTask)(taskOfRun(schedule, ownerPolicy), { manual, due, store: coworkStore, lease, ...(claimed ? { claimed } : {}), ...(trigger ? { trigger } : {}) });
        return lease.held();
    });
    await announceEnd(schedule, held);
}

/**
 * The start broke off before its run (the policy could not be read, the item's budget pause failed): the row an event
 * or a mail claimed for it closes with the error, rather than reading "Running" until the reaper. A row Run now claimed
 * is given back by runNow itself. The error goes on to the caller.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {string | null} runId
 * @param {unknown} err
 * @returns {Promise<never>}
 */
async function closeOnThrow(schedule, runId, err) {
    const error = err instanceof Error ? err : new Error(String(err));
    log.error(`[CoworkRunner] The start of ${schedule.id} broke off:`, error.message);
    await closeHeldRow(coworkStore, schedule, runId, error).catch((/** @type {unknown} */ e) => bestEffort('core/cowork/coworkRunner:closeOnThrow', e));
    throw error;
}

/**
 * Run now: the row is claimed before the press is answered, so the item runs from then on (a second press is refused,
 * and Stop has a run to stop), and the run follows in the background. Answers whether it was claimed. A start that
 * broke off before its run gives the claim back.
 * @param {Parameters<typeof executeTask>[0]} schedule
 * @param {StartDeps} [deps]
 */
async function runNow(schedule, deps) {
    const attempt = await claimAttempt(coworkStore, schedule, { manual: true });
    if (!attempt) return false;
    setImmediate(() => {
        executeCowork(schedule, { manual: true, claimed: attempt.runId }, deps).catch(async (/** @type {Error} */ err) => {
            log.error(`[CoworkRunner] Run-now failed for ${schedule.id}:`, err.message);
            await coworkStore.releaseRun(schedule.id, attempt.runId);
        }).catch((/** @type {unknown} */ e) => bestEffort('core/cowork/coworkRunner:runNow', e));
    });
    return true;
}

/**
 * How long a run may be open before the reaper closes it as interrupted: at
 * least thirty minutes, and always ten minutes more than a run may take
 * (./runDeadline.mts), so the reaper only ever closes what a stopped server
 * left behind and never a run its own deadline is about to end.
 */
function staleAfterMs() {
    return Math.max(30 * 60_000, runMaxMs() + 10 * 60_000);
}

async function processDueCowork() {
    try {
        // A crash or an early return mid-run leaves last_status='running' and
        // an open history row behind, and getDueSchedules skips 'running' — so
        // without this sweep that schedule never runs again. Reaping before
        // the query means a wedged item recovers on the very next tick.
        // A run that changed and sent nothing keeps its moment (./runRestart.mts), and is due again right below.
        await coworkStore.reapStaleRuns({ olderThanMs: staleAfterMs(), fence: require('./runFence.mts').cancelEngineRun, startsAgain: require('./runRestart.mts').startsAgain }).catch((e) => bestEffort('core/cowork/coworkRunner:processDueCowork', e));

        // Makings of steps whose server stopped are closed, so their task says so instead of "being set up" (stores/coworkPlanJobs.mts).
        // Beside the tick, never in front of it: what is due does not wait for it.
        require('../../stores/coworkPlanJobs.mts').coworkPlanJobs().closeSilent().catch((/** @type {unknown} */ e) => bestEffort('core/cowork/coworkRunner:planJobs', e));

        const due = await coworkStore.getDueSchedules();
        if (due.length === 0) return;

        log.info(`[CoworkRunner] Found ${due.length} due cowork schedule(s)`);

        for (let i = 0; i < due.length; i += MAX_CONCURRENT) {
            const batch = due.slice(i, i + MAX_CONCURRENT);
            await Promise.allSettled(batch.map(s => executeCowork(s, { due: true })));
        }
    } catch (err) {
        log.error('[CoworkRunner] Background checker error:', /** @type {Error} */ (err).message);
    }
}

// ── Run-history retention ───────────────────────────────
//
// cowork_runs keeps one row per attempt with the full result text (up to 50k
// chars) and nothing ever deleted it — the one unbounded growth cowork has.
// Same pattern as jobs/runRetention.js, the canonical reaper for automation
// runs: a platform-wide delete-by-age window, closed rows only, bounded
// batches. The delete is strictly age-based and therefore idempotent, so
// several replicas sweeping at once is safe without an advisory lock (the
// startupTasks orgHealth prune documents that precedent); it lives here
// rather than on the scheduler tick because this module already owns every
// other cowork_runs janitor (reapStaleRuns).
//
// Window: COWORK_RUN_RETENTION_DAYS (default 90). Set to 0 to disable.
const RETENTION_DAYS = (() => {
    const env = parseInt(process.env.COWORK_RUN_RETENTION_DAYS ?? '', 10);
    return Number.isFinite(env) ? env : 90;
})();
const RETENTION_BATCH_SIZE = 5000;
// Bound the work per pass so a huge backlog drains over several passes rather
// than holding long-running deletes. At 5k/batch this clears up to 100k/pass.
const RETENTION_MAX_BATCHES = 20;
const RETENTION_INTERVAL_MS = 60 * 60_000; // hourly, like the automation reaper

async function pruneOldRuns() {
    if (!RETENTION_DAYS || RETENTION_DAYS <= 0) {
        return { deleted: 0, disabled: true, ts: new Date().toISOString() };
    }
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60_000).toISOString();
    let deleted = 0;
    try {
        for (let i = 0; i < RETENTION_MAX_BATCHES; i++) {
            const n = await coworkStore.deleteRunsOlderThan(cutoff, { limit: RETENTION_BATCH_SIZE });
            deleted += n;
            if (n < RETENTION_BATCH_SIZE) break;
        }
    } catch (err) {
        // Retention is housekeeping: a failed pass just means the next hourly
        // one has slightly more to do.
        log.error(`[CoworkRunner] Retention pass error: ${/** @type {Error} */ (err).message}`);
    }
    if (deleted > 0) {
        log.info(`[CoworkRunner] Pruned ${deleted} cowork run(s) older than ${RETENTION_DAYS}d (cutoff ${cutoff})`);
    }
    return { deleted, cutoff, ts: new Date().toISOString() };
}

// ── Background timers ────────────────────────────────────
// Armed by start(), which boot calls (boot/startupJobs.js), never by requiring this
// module: the routes require it for executeCowork, and so does every script,
// generator and test that loads the app. All handles are unref'd.

/** @type {NodeJS.Timeout[] | null} */
let _timers = null;

/**
 * Start the scheduler tick and the retention sweep. Idempotent.
 * @returns {boolean} whether this call started them
 */
function start() {
    if (_timers) return false;
    _timers = [
        // First sweep after 10s so the stores and the migration have settled,
        // then every minute.
        setInterval(processDueCowork, RUNNER_INTERVAL_MS),
        setTimeout(processDueCowork, 10_000),
        // Retention runs hourly with a boot kickoff, a little after the
        // due-sweep's 10s so boot isn't doing both at once.
        setInterval(pruneOldRuns, RETENTION_INTERVAL_MS),
        setTimeout(pruneOldRuns, 30_000),
    ];
    for (const timer of _timers) timer.unref?.();
    // A plan run that waited for its owner's decision is closed when its journey ends (./planRunFollowUp.mts).
    require('./planRunFollowUp.mts').start();
    log.info('[CoworkRunner] Background runner started (60s interval)');
    return true;
}

/** Stop the timers start() armed (shutdown, tests). */
function stop() {
    // clearTimeout cancels an interval as well: both are the same kind of handle.
    for (const timer of _timers || []) clearTimeout(timer);
    _timers = null;
    require('./planRunFollowUp.mts').stop();
}

module.exports = {
    processDueCowork,
    executeCowork,
    runNow,
    pruneOldRuns,
    staleAfterMs,
    start,
    stop,
    // Exposed so a settings/UI surface can state the real window instead of
    // hard-coding "90 days" (mirrors jobs/runRetention.js exporting its own).
    RETENTION_DAYS,
    ownerScopeRefusal,
};
