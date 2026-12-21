// @typecheck
/**
 * The end of a run (moved verbatim out of execution.js's executeAutomation).
 *
 * finalizeRun turns how the run ended into its stored record and its effects:
 * the error class and remediation, the summary (reuse notes and binding
 * misses included), the approval token, the token vault flush, the terminal
 * row, the approval record, the outcome sentence, the onRunFinished hook and
 * the lifecycle event, then (./runFinalizeEffects.js) the marker release with
 * a secondary schedule's advancement, the notifications, and the primary
 * schedule's advancement. writeRunOutcome and withLastOutput are shared with
 * the early exits.
 *
 * Collaborators that sit inside the server's large import cycle (the
 * automation store, the engine, safety, cancellation, ...) are not required
 * here: execution.js hands them in as `deps` (its RUN_DEPS), so this module
 * stays outside that cycle (lint:scc-ratchet).
 */

const crypto = require('crypto');
const { isDurableWait } = require('../automationModel/durableWait.mts');
const isStepPause = status => status === 'awaiting_approval' || status === 'awaiting_form' || isDurableWait(status);
const { sanitizeError } = require('../privacy/errorSanitizer');
const { classifyUnknownError, remediationFor } = require('../automationErrors');
const { bindingMissSummary } = require('./bindingMisses');
const { truncationSummary } = require('./truncations');
// What this module needs from automation/ (a feature) comes through ./featurePorts.js.
const { runnerPort, hasRunnerPort } = require('./featurePorts');
const { releaseMarker, notifyRunEnd } = require('./runFinalizeEffects');
const { extendJourneyTablesForPause } = require('./tables/pauseExpiry');
const log = require('../../telemetry/log');

/**
 * The error as a user may see it, its stable class, and the remediation.
 * The raw error stays in the run row's `error` column for diagnostics
 * (server-only); user-facing notifications get the redacted line.
 */
function describeRunError({ runErrorObj, runErrorMsg, runStatus }) {
    const sanitized = runErrorObj ? sanitizeError(runErrorObj) : null;
    const userSafeError = sanitized
        ? (sanitized.error_first_line || `Failed (${sanitized.error_code})`)
        : runErrorMsg;
    // Stable, queryable class for the run (lights up the run-facets dashboard).
    const runErrorClass = (runStatus === 'error' && runErrorObj)
        ? (runErrorObj.errorClass || classifyUnknownError(runErrorObj))
        : null;
    // Nextcloud errors already embed "<cause> — <remediation>" in their text;
    // for other errors append a generic remediation so we never double it.
    const runRemediation = (runStatus === 'error' && !runErrorObj?.ncError && runErrorClass)
        ? remediationFor(runErrorClass)
        : null;
    return { userSafeError, runErrorClass, runRemediation };
}

/**
 * Counters only, never a key or a value (toolMemo.stats() cannot return
 * either). Reuse that is invisible is reuse nobody can audit: this is the one
 * place a person looking at a finished run can see that an answer was used
 * again instead of being asked for.
 *
 * The three are named separately because they are different facts: one says
 * "we asked once instead of two hundred times", the next says "we did not
 * contact this app at all" — the only one that explains a run holding
 * yesterday's data — and the last says the reuse was asked for and did
 * nothing, which must never be indistinguishable from never asking.
 */
function reuseNotesOf(ctx) {
    const memoStats = (() => {
        try { return ctx._toolMemo?.stats?.() || {}; } catch (_) { return {}; }
    })();
    const memoHits = memoStats.hits || 0;
    const durableHits = memoStats.durableHits || 0;
    const memoRefused = memoStats.refused || 0;
    /** @type {string[]} */
    const reuseNotes = [];
    if (memoHits > 0) reuseNotes.push(`${memoHits} look-up(s) answered from earlier in the run`);
    if (durableHits > 0) reuseNotes.push(`${durableHits} answered from an earlier run`);
    if (memoRefused > 0) reuseNotes.push(`${memoRefused} answer(s) too big to reuse, so they were asked again`);
    return reuseNotes;
}

/** The run's summary line. */
function runSummary({ automation, ctx, firstRunNeedsConfirm, runStatus, runErrorMsg, userSafeError, runRemediation, handledErrorCount }) {
    if (firstRunNeedsConfirm) return 'Awaiting first-run confirmation. Review the dry-run output and approve to run live.';
    // A pause is not a failure. Without this, a run waiting on a person
    // reads as "Failed: Approval required at step s3" in the run list.
    if (runStatus === 'awaiting_approval') return 'Waiting for approval.';
    if (runStatus === 'awaiting_time') return 'Waiting until the selected date and time.';
    if (runStatus === 'awaiting_callback') return 'Waiting for an external callback.';
    if (runStatus === 'awaiting_form') return 'Waiting for the visitor to fill in the next form page.';
    // Appended to every TERMINAL summary — success and failure alike. The
    // pause lines above stay clean on purpose: a paused run is not finished,
    // and "Waiting for approval." is the sentence the run list reads.
    const reuseNotes = reuseNotesOf(ctx);
    /**
     * @param {string} text
     */
    const withReuse = (text) => (reuseNotes.length ? `${text} — ${reuseNotes.join(', ')}` : text);
    // The reuse notes ride on the FAILURE line too. Kept only
    // in the success path, a run that fetched from an earlier run and
    // then blew up at step 9 would report neither counter — deleting the
    // evidence from exactly the runs someone opens asking "why did this
    // act on yesterday's data and then fail?".
    // Mappings that found nothing ride on both lines too: on a failure
    // they are often WHY ("to is required" because its mapping was empty).
    const misses = bindingMissSummary(ctx._bindingMisses) + truncationSummary(ctx._truncations);
    if (runErrorMsg) return withReuse(`${runRemediation ? `Failed: ${userSafeError}. ${runRemediation}` : `Failed: ${userSafeError}`}${misses}`);
    const base = runnerPort('summarise').summariseDefinition(automation.definition || {}).summary;
    const withErrors = handledErrorCount > 0
        ? `${base} — ${handledErrorCount} step error(s) handled by error branch`
        : base;
    return withReuse(`${withErrors}${misses}`);
}

/** The terminal (or paused) run row. */
function terminalPatch({ firstRunNeedsConfirm, runStatus, finishedAt, startedAt, runErrorMsg, runErrorObj, runErrorClass, summary, handledErrorCount, approvalToken }) {
    return {
        status: firstRunNeedsConfirm ? 'awaiting_confirm' : runStatus,
        finishedAt,
        durationMs: Date.now() - startedAt,
        error: runErrorMsg,
        ...(runErrorClass ? { errorClass: runErrorClass } : {}),
        summary,
        ...(handledErrorCount > 0 ? { handledErrorCount } : {}),
        // A callback POST may have registered its digest before the flow
        // failed, ended or took a different branch. Only a saved wait keeps it.
        callbackTokenHash: runStatus === 'awaiting_callback' ? runErrorObj?.tokenHash || null : null,
        ...(isStepPause(runStatus)
            ? {
                awaitingStepId: runErrorObj?.stepId || null,
                // Only approvals mint a token; a form's credential is the
                // session id the visitor's browser already holds.
                approvalToken,
                // §WS2.2 — persist the deadline so the approve endpoint's 410
                // guard and the reaper's expiry pass actually fire. A form page
                // always has one: someone is sitting in front of it.
                awaitingStepExpiresAt: runErrorObj?.expiresAt || null,
            }
            : {}),
    };
}

// A failed directory lookup or transaction cannot leave a run waiting for a
// decision that nobody can give. A late cancellation wins the same row lock.
// Guard the fallback too: a successful COMMIT can lose its acknowledgement.
async function endUnstoredPause(store, id, patch) {
    const current = await store.getRun(id);
    if (!current || current.status !== 'running') return null;
    const cancelled = current.cancelRequested;
    const runStatus = cancelled ? 'cancelled' : 'error';
    const runErrorClass = cancelled ? null : isDurableWait(patch.status) ? 'wait_failed' : 'approval_request_failed';
    const userSafeError = cancelled ? null : isDurableWait(patch.status) ? 'Could not save this wait.' : 'Could not save this approval request. Review completed steps before retrying.';
    const summary = userSafeError || 'Cancelled before waiting for a response.';
    const changed = await store.updateRun(id, {
        status: runStatus, summary, errorClass: runErrorClass, error: userSafeError,
        finishedAt: patch.finishedAt, durationMs: patch.durationMs,
    }, { status: 'running' });
    if (!changed) return null;
    await store.closeAwaitingStepRow(id, patch.awaitingStepId, patch.status, runStatus)
        .catch(e => log.warn(`[automationRunner] could not close waiting step for ${id}: ${e.message}`));
    return { runStatus, runErrorClass, userSafeError, summary };
}

/**
 * @param {RunDeps} deps  execution.js's RUN_DEPS
 * @param {any} outcome  what raceRunDag answered
 * @returns {Promise<any>} the run row, with `lastOutput` attached
 */
async function finalizeRun(deps, {
    seedRows = undefined, automation, run, ctx, runState, tokenVault, startedAt, firstRunNeedsConfirm,
    outcome: { runResult, runErrorObj, runErrorMsg, runStatus },
    claim, triggerKind, effectiveMode, testRun,
    onRunFinished, emitLifecycle,
}) {
    const { automationStore, loadApprovalLifecycle } = deps;
    const { ApprovalRequiredError } = deps.engine;
    let { userSafeError, runErrorClass, runRemediation } = describeRunError({ runErrorObj, runErrorMsg, runStatus });

    const finishedAt = new Date().toISOString();
    // §WS4: failures absorbed by on_error branches. The run still reports
    // 'success', but the summary + handled_error_count make the recoveries
    // visible in the run history.
    const handledErrorCount = Array.isArray(runState._handledErrors) ? runState._handledErrors.length : 0;
    let summary = runSummary({ automation, ctx, firstRunNeedsConfirm, runStatus, runErrorMsg, userSafeError, runRemediation, handledErrorCount });
    const isApprovalPause = runStatus === 'awaiting_approval' && runErrorObj instanceof ApprovalRequiredError;

    // For awaiting_approval, persist the approval token + the step id so
    // the resume endpoint can validate and continue.
    const approvalToken = isApprovalPause ? crypto.randomBytes(24).toString('hex') : null;

    const terminal = terminalPatch({ firstRunNeedsConfirm, runStatus, finishedAt, startedAt, runErrorMsg, runErrorObj, runErrorClass, summary, handledErrorCount, approvalToken });

    // Commit a successful terminal status and the evaluation together. A
    // poll between two writes must not give the draft a false green light.
    const patch = {
        ...terminal,
        // Write the graph checkpoint in the same guarded transition as
        // the approval or form. A reader must never see half a pause.
        ...(isStepPause(terminal.status) && runErrorObj?.walk
            ? { profile: { ...ctx.profile, walk: { ...runErrorObj.walk, seedRows, parentRunId: run.parentRunId ?? null } } } : {}),
        ...(terminal.status === 'success' ? { outcome: await successfulOutcome(deps, run, automation, handledErrorCount) } : {}),
    };
    // Persist the token vault before the run row goes terminal. This is the
    // hand-off point: an approval pause resumes in another process, and a
    // retry-from-step seeds its vault from this run — both need the map on disk.
    await tokenVault.flush();
    let approvalRow = null;
    const pausedStatus = isStepPause(patch.status);
    let written;
    if (!firstRunNeedsConfirm && isApprovalPause) {
        const { createApprovalOnPause } = loadApprovalLifecycle();
        approvalRow = await createApprovalOnPause({ automation, run, err: runErrorObj, pause: patch });
        written = !!approvalRow;
    } else {
        // The run ID identifies this execution leg. A concurrent reaper can
        // close it while the worker is preparing this update.
        written = await automationStore.updateRun(run.id, patch, { status: 'running', notCancelled: pausedStatus });
    }
    if (!written) {
        const fallback = pausedStatus ? await endUnstoredPause(automationStore, run.id, patch) : null;
        if (!fallback) {
            const row = await automationStore.getRun(run.id);
            await releaseMarker(deps, { automation, claim, runStatus: row?.status || 'error', finishedAt });
            return withLastOutput(row, null);
        }
        ({ runStatus, runErrorClass, userSafeError, summary } = fallback);
        runErrorMsg = userSafeError;
        runErrorObj = userSafeError ? new Error(userSafeError) : null;
    }

    // Tables the journey wrote must outlive the wait: the leg that resumes reads them.
    if (!firstRunNeedsConfirm && (isStepPause(runStatus))) {
        await extendJourneyTablesForPause(automationStore, run, runErrorObj?.expiresAt || null);
    }

    // Stream the terminal state so the executions list + open execution flip
    // from running → final without a refresh.
    const finalStatus = firstRunNeedsConfirm ? 'awaiting_confirm' : runStatus;

    // Handoff 5: the run's one-sentence outcome ({ code, params, text }), read
    // off the rows it recorded. After the approval row exists, so a paused run
    // can say whom it waits on; before onRunFinished and the lifecycle event,
    // so whoever reacts to those reads a complete row.
    const paused = isStepPause(runStatus);
    if (finalStatus !== 'success') await writeRunOutcome(deps, {
        runId: run.id,
        status: finalStatus,
        definition: automation.definition,
        error: runErrorObj ? {
            message: runErrorMsg,
            errorClass: runErrorClass,
            ncCode: runErrorObj.ncError?.code || null,
        } : null,
        awaitingStepId: paused ? (runErrorObj?.stepId || null) : null,
        approval: approvalRow,
        ownerId: automation.userId,
        handledErrorCount,
    });

    if (!firstRunNeedsConfirm && paused) await formJourneyPaused({ automation, run, ctx, runStatus, runErrorObj });

    // The run row is TERMINAL (or paused) on disk now — the second moment a
    // caller can act on, mirroring onRunCreated. The public form uses it to
    // stamp "completed" on the answers row once the journey has no more pages
    // to ask. Best-effort by the same contract: bookkeeping never takes a
    // run down.
    // Refreshes triggered by the completion event should see the new status.
    const reported = patch.outcome?.code === 'partial' ? 'partial' : finalStatus;
    await releaseMarker(deps, { automation, claim, runStatus: reported, finishedAt });

    if (typeof onRunFinished === 'function') {
        try { await onRunFinished(run, { status: finalStatus }); } catch (e) {
            log.warn(`[automationRunner] onRunFinished hook failed for run ${run.id}: ${/** @type {Error} */ (e).message}`);
        }
    }
    if (runStatus === 'error') {
        emitLifecycle('run.failed', { status: 'error', errorClass: runErrorClass, error: userSafeError, durationMs: Date.now() - startedAt });
    } else {
        emitLifecycle('run.finished', { status: finalStatus, durationMs: Date.now() - startedAt, handledErrorCount });
    }

    await notifyRunEnd(deps, { automation, run, firstRunNeedsConfirm, runStatus: reported, runErrorObj, summary, userSafeError, triggerKind, effectiveMode, testRun, approvalRow, resumed: !!ctx?.resumedFromStepId });

    return withLastOutput(await automationStore.getRun(run.id), runResult?.lastOutput ?? null);
}


/**
 * A form journey paused (automation/formJourney.mts, through the port): its
 * visitor session is held open to the pause deadline + 1 h, and a page due
 * after an approval is announced to the submitter. Production and test runs
 * alike. Best-effort: bookkeeping never takes a run down, and a process that
 * registered no ports (a unit test) simply skips it.
 */
async function formJourneyPaused({ automation, run, ctx, runStatus, runErrorObj }) {
    if (!hasRunnerPort('formJourney')) return;
    try {
        await runnerPort('formJourney').paused({
            run, status: runStatus, expiresAt: runErrorObj?.expiresAt || null, automation,
            resumedFromStepId: ctx?.resumedFromStepId || null,
        });
    } catch (e) {
        log.warn(`[AutomationRunner] form journey bookkeeping failed for run ${run.id}: ${/** @type {Error} */ (e).message}`);
    }
}

async function successfulOutcome(deps, run, automation, handledErrorCount) {
    try {
        const { resolveRunOutcome, storeOutcomeDeps } = deps.loadRunOutcome();
        return await resolveRunOutcome({
            runId: run.id, rootRunId: run.rootRunId, status: 'success', definition: automation.definition,
            ownerId: automation.userId, handledErrorCount,
        }, storeOutcomeDeps(deps.automationStore));
    } catch (e) {
        log.warn(`[AutomationRunner] could not prepare the outcome of run ${run.id}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * Write a run's outcome sentence (automation/runOutcome.js). Best-effort by
 * contract: a sentence that cannot be built or stored never fails the run.
 */
async function writeRunOutcome(deps, input) {
    const { automationStore, loadRunOutcome } = deps;
    try {
        const { resolveRunOutcome, storeOutcomeDeps } = loadRunOutcome();
        const outcome = await resolveRunOutcome(input, storeOutcomeDeps(automationStore));
        await automationStore.updateRun(input.runId, { outcome }, { status: input.status });
    } catch (e) {
        log.warn(`[AutomationRunner] could not write the outcome of run ${input.runId}: ${/** @type {Error} */ (e).message}`);
    }
}

/**
 * Attach the run's final step output to the run row `executeAutomation`
 * returns.
 *
 * `lastOutput` is NOT a column — `rowToRun` (stores/automationStore/rowMappers.js)
 * never had it, and only `runDag` produces it (automationRunner/engine.js). But
 * three callers return an automation's result to an AI agent and read it straight
 * off this object, so all three silently answered `null` for every call:
 *   - runStepAsTool (below) — a Reusable Step used as a chat tool
 *   - automation/agentCallableTools.js — an agent-callable automation
 *   - routes/automation/webhooksAndRunOps.js — POST /:id/agent-invoke
 * The agent ran the automation and was told nothing came back.
 *
 * Attached in memory, never persisted: run rows stay the audit trail, and the
 * per-step outputs are already recorded (automation_run_steps). Every exit path
 * sets the key — `null` on the early ones — so no caller has to test for it.
 */
function withLastOutput(runRow, lastOutput) {
    return runRow ? { ...runRow, lastOutput: lastOutput ?? null } : runRow;
}

module.exports = { finalizeRun, writeRunOutcome, withLastOutput, runSummary };

/**
 * @typedef {import('./runSetup').RunAutomation} RunAutomation
 * @typedef {import('./runSetup').RunRow} RunRow
 * @typedef {import('./runSetup').RunDeps} RunDeps
 * How a run ended, as raceRunDag caught it: an Error, a pause, or nothing.
 * @typedef {(import('./runnerError.types').RunnerError & { ncError?: { code?: string }, stepId?: string,
 *   expiresAt?: string | null, prompt?: string }) | null} RunErrorObj
 * @typedef {{ _toolMemo?: { stats?: () => { hits?: number, durableHits?: number, refused?: number } },
 *   _bindingMisses?: Parameters<typeof bindingMissSummary>[0], _truncations?: Parameters<typeof truncationSummary>[0] }} SummaryCtx
 */
