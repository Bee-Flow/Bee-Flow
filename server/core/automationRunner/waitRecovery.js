// @typecheck strict
'use strict';

const store = require('../../stores/automationStore');
const { resumeFromStep } = require('./resume');
const { startCapped } = require('./startCapped.mts');
const { acceptsCallback } = require('./durableWait.mts');
const { emitRunClosed } = require('../runEventBus');
const { HttpError } = require('../http/errors');
const { ContinuationRefused } = require('./heldDefinitions');
const log = require('../../telemetry/log');

/** @typedef {import('../automationModel/durableWait.mts').WaitHandoff} WaitHandoff */

/**
 * Wait only for the durable acceptance of a child, which atomically consumes
 * the parent. A slow step after a wait must not hold up the whole timer batch.
 * @param {WaitHandoff} waitHandoff
 * @param {Record<string, unknown> | null} [data]
 */
async function continueWait(waitHandoff, data = null) {
    const { id, stepId } = waitHandoff;
    const decision = { resumedAt: new Date().toISOString(), ...(data ? { data } : {}) };
    return startCapped(onRunCreated => resumeFromStep(id, stepId, { decision, waitHandoff, onRunCreated }),
        { respond: 'created', label: 'automation/waits' });
}

// Only explicit refusals are final. A failed lookup, a full queue or a
// database error must leave the parent usable after the outage clears.
const terminalReasons = new Map([
    ['automation_owner_inactive', 'The owner of this automation can no longer run it.'],
    ['resume_owner_changed', 'The owner changed while this run was waiting. Start a new run.'],
    ['resume_version_missing', 'The original automation version is no longer available. Start a new run.'],
    ['resume_automation_missing', 'The automation is no longer available.'],
    ['resume_history_missing', 'The previous results are unavailable. Start a new run.'],
]);

/** @param {unknown} error */
function terminalRefusal(error) {
    if (error instanceof ContinuationRefused) {
        return { code: 'continuation_refused', summary: 'The current policy prevents this run from continuing.' };
    }
    if (!(error instanceof HttpError) || error.status !== 409) return null;
    const summary = terminalReasons.get(error.code);
    return summary ? { code: error.code, summary } : null;
}

/** @param {Awaited<ReturnType<typeof store.closeDurableWait>>} closed */
function reportClosed(closed) {
    if (!closed) return;
    const { errorClass, error, summary } = closed;
    emitRunClosed(closed, { status: 'error', errorClass, error, summary });
}

/**
 * @param {WaitHandoff} handoff
 * @param {Record<string, unknown> | null} data
 * @param {string | null} lease
 */
async function settleWait(handoff, data, lease) {
    try {
        await continueWait(handoff, data);
        return true;
    } catch (error) {
        if (error instanceof Error && error.code === 'run_changed') return false;
        const refusal = terminalRefusal(error);
        if (!refusal) throw error;
        reportClosed(await store.refuseDurableWait(handoff, refusal, lease));
        return false;
    }
}

/**
 * The caller sees the same refusal for an unknown leg, wrong credential,
 * expired wait or repeated delivery. A concurrent rotation is checked again
 * under the database lock. Never echo or store the bearer in callback data.
 * @param {string} id
 * @param {string} token
 * @param {Record<string, unknown>} data
 */
async function resumeCallback(id, token, data) {
    if (!id || id.length > 128 || token.length !== 43) return false;
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text) > 16384 || text.includes(token)) return false;
    const wait = await store.liveCallback(id);
    if (!wait || !acceptsCallback(wait.tokenHash, token)) return false;
    // Authenticate before distinguishing an early reply from a missing wait.
    // The sender can retry once the POST and checkpoint have committed.
    if (!wait.stepId) throw new HttpError(503, 'callback_pending', 'The callback is not ready yet.');
    return settleWait({ kind: 'callback', id, stepId: wait.stepId, tokenHash: wait.tokenHash }, data, null);
}

async function processDueWaits() {
    const due = await store.claimDueWaits();
    for (const { id, stepId, status, lease } of due) {
        try {
            if (status === 'awaiting_time') {
                await settleWait({ kind: 'time', id, stepId }, null, lease);
            } else {
                reportClosed(await store.closeDurableWait(id, stepId, status, true));
            }
        } catch {
            log.warn('[AutomationRunner] could not settle wait for run ' + id + ', will retry');
        }
    }
}

module.exports = { processDueWaits, resumeCallback, continueWait };
