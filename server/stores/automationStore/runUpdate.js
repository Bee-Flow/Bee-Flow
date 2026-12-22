// @typecheck strict
'use strict';

const { buildUpdate } = require('../lib/sqlBuilder');

const RUN_COLUMNS = {
    queueInput: 'queue_input', queueMarker: 'queue_marker',
    status: 'status', startedAt: 'started_at', finishedAt: 'finished_at',
    durationMs: 'duration_ms', error: 'error', summary: 'summary',
    // Phase 2 approval flow
    awaitingStepId: 'awaiting_step_id',
    approvalToken: 'approval_token',
    callbackTokenHash: 'callback_token_hash',
    // §27a — optional deadline on the awaiting_approval state.
    awaitingStepExpiresAt: 'awaiting_step_expires_at',
    // §25 — typed error class so the activity dashboard can filter
    // by error category without parsing the free-text message.
    errorClass: 'error_class',
    // §WS4 — count of step failures absorbed by on_error branches.
    handledErrorCount: 'handled_error_count',
    // FRM-08 — the signed-in person who submitted a form (the public form
    // route writes it the moment the run exists).
    submittedByUserId: 'submitted_by_user_id',
    // Handoff 5: the structured one-sentence outcome ({ code, params, text }).
    // Serialised here, so a caller passes the object.
    outcome: 'outcome_json',
    profile: 'run_profile',
};

/**
 * @param {string} id
 * @param {Record<string, unknown>} updates
 * @param {{status?: string, queueAttempt?: number, stepId?: string|null, notCancelled?: boolean}} [expected]
 */
function buildRunUpdate(id, updates, expected = {}) {
    const write = { ...updates };
    if (expected.status === 'queued' && write.status && write.status !== 'queued') {
        write.queueInput = null;
        write.queueMarker = null;
    }
    for (const key of ['outcome', 'profile']) {
        if (write[key] != null) write[key] = JSON.stringify(write[key]);
    }
    return buildUpdate({
        table: 'automation_runs',
        updates: write,
        columnMap: RUN_COLUMNS,
        where: [
            { col: 'id', value: id },
            ...(expected.status ? [{ col: 'status', value: expected.status }] : []),
            ...(expected.status === 'queued' ? [{ col: 'queue_attempt', value: expected.queueAttempt ?? 0 }] : []),
            ...(expected.notCancelled ? [{ col: 'cancel_requested', value: false }] : []),
            ...(expected.stepId ? [{ col: 'awaiting_step_id', value: expected.stepId }] : []),
        ],
        quoteCols: true,
    });
}

module.exports = { buildRunUpdate };
