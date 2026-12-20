// @typecheck strict
/**
 * Phase `fill` — run the automation once so the table has rows before the app
 * is built on it. Mirrors routes/automation/runs.js: `executeAutomation`
 * raced against a 60 s guard; the run id is captured through `onRunCreated`
 * the moment the run row exists, so a timed-out request still knows which run
 * to follow. `refreshFillPhase` turns a run's terminal status into the
 * phase's: the GET route and the background completion both call it.
 */

'use strict';

const { copyFor } = require('../copy');
const { canReadRunData } = require('../../auth/callerRunVisibility');
const { inOwnerScope, pollJourney } = require('../../core/automationModel/pollJourney.mts');
const log = require('../../telemetry/log');
const { fallback, bestEffort } = require('../../utils/bestEffort');

const RESPONSE_TIMEOUT_MS = 60_000;
const STALE_MS = 15 * 60_000;
const TERMINAL_RUN = new Set(['success', 'error', 'skipped', 'cancelled', 'failed']);

/**
 * @typedef {{ [k: string]: unknown, datatableId?: string, datatableScope?: { kind: string, id: string },
 *   runId?: string, rowsBefore?: number, rowCount?: number, runStatus?: string | null }} FillArtifacts
 * @typedef {{ userId: string, organizationId?: string | null }} Owner
 * @typedef {{ playbook: Owner, automationId: string | null | undefined, locale?: string | null }} FillContext
 * @typedef {{
 *   automationStore: Pick<typeof import('../../stores/automationStore'), 'getAutomation' | 'getRun' | 'getRunsInChain'>,
 *   runner: Pick<typeof import('../../core/automationRunner'), 'executeAutomation'>,
 *   datatableStore: Pick<typeof import('../../stores/datatableStore'), 'getDatatable'>,
 *   timeoutMs?: number,
 * }} FillDeps
 */

/**
 * @param {FillArtifacts | null | undefined} artifacts
 * @param {Pick<FillDeps, 'datatableStore'>} deps
 */
async function currentRowCount(artifacts, deps) {
    const { datatableStore } = deps;
    const id = artifacts && artifacts.datatableId;
    const scope = artifacts && artifacts.datatableScope;
    if (!id || !scope) return null;
    const table = await datatableStore.getDatatable(id, scope).catch((e) => fallback('playbooks/phases/fillPhase:currentRowCount', e, null));
    return table ? (Number(table.rowCount) || 0) : null;
}

/**
 * @param {FillContext & { tableArtifacts: FillArtifacts | null | undefined, onRunCreated?: (run: Record<string, any>) => void }} ctx
 * @param {FillDeps} deps
 * @returns {Promise<{ ok:false, code: string, error: string } | { ok:true, run: object|null, runId: string|null, timedOut: boolean, rowsBefore: number|null, runPromise: Promise<unknown> }>}
 */
async function startFillPhase({ playbook, automationId, tableArtifacts, onRunCreated }, deps) {
    const { automationStore, runner } = deps;
    const timeoutMs = Number.isFinite(deps.timeoutMs) ? /** @type {number} */ (deps.timeoutMs) : RESPONSE_TIMEOUT_MS;
    if (!automationId) return { ok: false, code: 'automation_missing', error: 'The automation phase produced no automation to run.' };
    const a = await automationStore.getAutomation(automationId);
    if (!a) return { ok: false, code: 'automation_missing', error: 'The automation no longer exists.' };
    if (!await inOwnerScope(a, playbook)) return { ok: false, code: 'not_owner', error: 'That automation is not yours.' };
    const kind = a.definition && a.definition.trigger && a.definition.trigger.kind;
    if (kind !== 'manual') {
        return { ok: false, code: 'trigger_not_manual', error: `The automation starts on "${kind || 'unknown'}", not by hand — a manual trigger is needed to run it once here.` };
    }
    const rowsBefore = await currentRowCount(tableArtifacts, deps);
    let runId = null;
    let timedOut = false;
    /** @type {NodeJS.Timeout | undefined} */
    let guardTimer;
    const guard = new Promise((resolve) => { guardTimer = setTimeout(() => { timedOut = true; resolve(null); }, timeoutMs); });
    // Set from the runner's callbacks, so the compiler cannot follow it.
    let runError = /** @type {Error | null} */ (null);
    // Cleared however this ends (a run that beat the guard, a runner that threw):
    // left armed, the timer would hold this closure for the rest of the minute.
    try {
        const runPromise = runner.executeAutomation(a, {
            triggerKind: 'manual',
            triggerPayload: {},
            mode: 'live',
            startedByUserId: playbook.userId,
            onRunCreated: (run) => {
                runId = run && run.id ? run.id : null;
                if (typeof onRunCreated === 'function') { try { onRunCreated(run); } catch (err) { bestEffort('playbooks/phases/fillPhase:onRunCreated', err); /* observer */ } }
            },
        }).catch(/** @param {Error} e @returns {null} */ (e) => { runError = e; log.error('[playbooks/fill] run error:', e && e.message); return null; });
        const run = await Promise.race([runPromise, guard]);
        // A rejection before the runner ever created a run row would come back as
        // `{ ok: true, runId: null }`, which the route would persist as `running` — and
        // `refreshFillPhase` would return early on a missing id, so the stale guard
        // could never fire and the phase would spin for ever on "Starting the automation…".
        if (!run && !runId && !timedOut) {
            return {
                ok: false,
                code: 'run_not_started',
                error: runError ? `The automation could not be started: ${runError.message}` : copyFor(null).runNeverStarted,
            };
        }
        return { ok: true, run: run || null, runId: (run && run.id) || runId, timedOut: timedOut && !run, rowsBefore, runPromise };
    } finally {
        clearTimeout(guardTimer);
    }
}

/**
 * The run id is a reference, never a grant. The preceding automation phase
 * and the playbook's owner determine which journey this phase may read.
 * @param {string} id
 * @param {FillDeps['automationStore']} store
 * @param {FillContext} context
 */
async function currentFillRun(id, store, { playbook, automationId }) {
    if (!automationId) return false;
    const root = await store.getRun(id);
    if (!root) return null;
    if (root.id !== id || (root.rootRunId ?? id) !== id) return false;
    const journey = await pollJourney(store, root, {
        userId: playbook.userId, organizationId: playbook.organizationId, automationId, triggerKind: 'manual',
        accept: leg => leg.startedByUserId === playbook.userId && canReadRunData(leg, playbook.userId),
    });
    return journey?.current ?? false;
}

/**
 * The phase as the run's status says it is. Returns null when nothing
 * changed (still running, not stale); else `{ status, artifacts, summary?,
 * error? }` for the caller to apply. `locale` is the playbook's — the summary
 * is read by the person, not by a model.
 * @param {{ artifacts?: FillArtifacts, startedAt?: string } | null | undefined} phase
 * @param {Pick<FillDeps, 'automationStore' | 'datatableStore'>} deps
 * @param {number} now
 * @param {FillContext} context
 */
async function refreshFillPhase(phase, deps, now, context) {
    const copy = copyFor(context.locale ?? null);
    const { automationStore } = deps;
    const art = (phase && phase.artifacts) || {};
    const startedAt = phase && phase.startedAt ? Date.parse(phase.startedAt) : NaN;
    const stale = Number.isFinite(startedAt) && now - startedAt > STALE_MS;
    // The stale guard sits ABOVE the id check on purpose: a phase whose run was
    // never created has nothing to poll, and must not be polled for ever.
    if (!art.runId) return stale ? { status: 'failed', artifacts: art, error: copy.runNeverStarted } : null;
    const run = await currentFillRun(art.runId, automationStore, context).catch((e) => fallback('playbooks/phases/fillPhase:refreshFillPhase', e, null));
    if (run === false) return { status: 'failed', artifacts: art, error: copy.runUnavailable };
    const rowCount = await currentRowCount(art, deps);
    const rowsBefore = Number.isFinite(art.rowsBefore) ? /** @type {number} */ (art.rowsBefore) : 0;
    const added = rowCount == null ? null : Math.max(0, rowCount - rowsBefore);
    const artifacts = { ...art, runStatus: run ? run.status : art.runStatus || null, ...(rowCount == null ? {} : { rowCount }) };
    // The original phase owns the budget. A handoff never resets its clock.
    if (stale && (!run || !TERMINAL_RUN.has(run.status) || Date.parse(run.finishedAt || '') > startedAt + STALE_MS)) {
        return { status: 'failed', artifacts, error: copy.runTimedOut };
    }
    if (run && TERMINAL_RUN.has(run.status)) {
        if (run.status === 'success') {
            return { status: 'awaiting', artifacts, summary: copy.rowsAdded(added, rowCount) };
        }
        return { status: 'failed', artifacts, error: run.error || copy.runFailed(run.status) };
    }
    const changed = (run && run.status !== (art.runStatus ?? 'running')) || artifacts.rowCount !== art.rowCount;
    return changed ? { status: 'running', artifacts } : null;
}

module.exports = { startFillPhase, refreshFillPhase, RESPONSE_TIMEOUT_MS, STALE_MS };
