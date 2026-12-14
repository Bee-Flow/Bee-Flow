// @typecheck
'use strict';

// Simulate the guarded run insert in the in-memory queue and form route
// fixtures. Contention, rollback and token checks have real PostgreSQL tests.
const { randomUUID } = require('node:crypto');

function reserve(row, work, leaseMs) {
    if (!row || row.pendingWork) return false;
    Object.assign(row, { pendingWork: structuredClone(work), pendingAttempts: 0, leaseUntil: Date.now() + leaseMs });
    return true;
}

function clear(row, claimId) {
    if (row?.pendingWork?.claimId === claimId) Object.assign(row, { pendingWork: null, pendingAttempts: 0, leaseUntil: null });
}

function recover(row) {
    row.pendingAttempts = (row.pendingAttempts || 0) + 1;
    row.leaseUntil = Date.now() + 120_000;
    row.pendingWork.claimId = randomUUID();
    return { ...row };
}

function linkedRun(state, run, opts, parentId = null) {
    const { sessionId, claimId } = opts.formLease;
    const row = state.sessions.get(sessionId);
    if (row?.pendingWork?.claimId !== claimId) return null;
    if (!run?.id || run.status === 'cancelled') return run;
    row.runId = run.id;
    if (parentId && opts.claimFormPage) {
        const parent = state.runs.get(parentId);
        Object.assign(parent, {
            status: 'success', awaitingStepId: null, finishedAt: new Date().toISOString(),
            summary: `Continued from the form — see run ${run.id}`,
        });
        clear(row, claimId);
    }
    return run;
}

function receiptsFor(state) {
    return {
        async reserveFormReceipt({ token, visitorId, sessionId, nonce, csrf }) {
            const requestHash = JSON.stringify([token, visitorId, sessionId, nonce]);
            const proof = /^[a-f0-9]{48}$/.test(nonce) ? csrf : null;
            const row = state.receipts.get(requestHash);
            if (row?.claimId) return { state: 'busy' };
            if (row) return { state: 'received', sessionId: proof && proof === row.proof ? row.sessionId : null };
            const claimId = randomUUID();
            state.receipts.set(requestHash, { proof, claimId });
            return { state: 'new', receipt: { requestHash, claimId } };
        },
        async releaseFormReceipt({ requestHash, claimId }) {
            if (state.receipts.get(requestHash)?.claimId === claimId) state.receipts.delete(requestHash);
        },
        async setFormSessionPending(id, work, leaseMs, { receipt, uploadIds }) {
            if (state.persistenceError) throw state.persistenceError;
            if (!reserve(state.sessions.get(id), work, leaseMs)) return false;
            if (work.kind === 'submit' && !work.isTest) state.touched += 1;
            for (const uploadId of uploadIds || []) state.uploads.get(uploadId).claimedAt = new Date().toISOString();
            if (receipt) Object.assign(state.receipts.get(receipt.requestHash), { claimId: null, sessionId: id });
            return true;
        },
    };
}

module.exports = { receiptsFor, reserve, clear, recover, linkedRun };
