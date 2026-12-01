/**
 * The job store of coworkPlanJob.mts in memory, for the tests that start a job without a database: the same calls and
 * the same rules as stores/coworkPlanJobs.mts (whose own tests run it on PGlite).
 */

'use strict';

/** @returns {import('./coworkPlanJob.mts').JobDeps & { rows: Map<string, any>, cancelled: string[] }} */
function memoryJobs() {
    /** @type {Map<string, any>} */
    const rows = new Map();
    /** @type {string[]} */
    const cancelled = [];
    const ours = (/** @type {string} */ id, /** @type {string} */ jobId) => {
        const row = rows.get(id);
        return row?.jobId === jobId && row.status === 'running' ? row : null;
    };
    return {
        rows, cancelled, beatEveryMs: 5, followEveryMs: 5,
        cancelRun: async (id) => { cancelled.push(id); },
        jobs: {
            claim: async ({ scheduleId, jobId, kind, briefHash }) => {
                const now = rows.get(scheduleId);
                if (now?.status === 'running' && !(kind === 'make' && now.kind === 'make' && now.briefHash !== briefHash)) return null;
                const row = {
                    scheduleId, jobId, kind, status: 'running', phase: 'thinking', progress: { round: 0, steps: [], step: null }, briefHash, automationId: null, tryId: null,
                    errorCode: null, errorText: null, summary: null, startedAt: new Date().toISOString(), finishedAt: null, stop: false,
                };
                rows.set(scheduleId, row);
                return { ...row };
            },
            beat: async (id, jobId) => ({ ours: !!ours(id, jobId), stop: ours(id, jobId)?.stop === true }),
            setProgress: async (id, jobId, phase, progress) => { Object.assign(ours(id, jobId) ?? {}, { phase, progress }); },
            note: async (id, jobId, what) => { Object.assign(ours(id, jobId) ?? {}, what); },
            finish: async (id, jobId, end) => {
                const row = ours(id, jobId);
                if (row) Object.assign(row, { errorCode: null, errorText: null, summary: null, ...end, finishedAt: new Date().toISOString() });
                return !!row;
            },
            getJob: async (id) => (rows.has(id) ? { ...rows.get(id) } : null),
        },
    };
}

module.exports = { memoryJobs };
