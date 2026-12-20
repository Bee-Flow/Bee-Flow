// @typecheck strict
'use strict';

const store = require('../../stores/automationStore');
const { resumeFromStep } = require('./resume');
const { startCapped } = require('./startCapped.mts');
const { acceptsCallback } = require('./durableWait.mts');
const { emitRunClosed } = require('../runEventBus');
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
    try {
        await continueWait({ kind: 'callback', id, ...wait }, data);
        return true;
    } catch (error) {
        if (error instanceof Error && error.code === 'run_changed') return false;
        throw error;
    }
}

async function processDueWaits() {
    const due = await store.claimDueWaits();
    for (const { id, stepId, status } of due) {
        try {
            if (status === 'awaiting_time') {
                await continueWait({ kind: 'time', id, stepId });
            } else {
                const closed = await store.closeDurableWait(id, stepId, status, true);
                if (closed) emitRunClosed(closed, { status: 'error', summary: closed.summary });
            }
        } catch (error) {
            // A cancellation can beat the sweep. Other failures leave the
            // parent resumable once the short claim expires.
            if (!(error instanceof Error && error.code === 'run_changed')) {
                log.warn('[AutomationRunner] could not settle wait for run ' + id + ', will retry');
            }
        }
    }
}

module.exports = { processDueWaits, resumeCallback, continueWait };
