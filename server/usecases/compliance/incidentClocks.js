// @typecheck strict
// The statutory clocks an incident row carries, each with the stamp that
// satisfies it (the same pairs as incidentStore.nextOpenDeadline). The
// authority stage reads `deadline_at`, which the store keeps at the EARLIEST
// open clock of the row; when that coincides with a stage of its own column,
// the stage listed first wins the tie, so `next_stage` names what is due.
const INCIDENT_CLOCKS = Object.freeze([
    Object.freeze({ stage: 'early_warning', due: 'early_warning_due_at', done: 'early_warning_sent_at' }),
    Object.freeze({ stage: 'customer_notice', due: 'customer_notice_due_at', done: 'customer_notified_at' }),
    Object.freeze({ stage: 'final_report', due: 'final_report_due_at', done: 'final_report_sent_at' }),
    Object.freeze({ stage: 'authority', due: 'deadline_at', done: 'authority_notified_at' }),
]);

/**
 * → `{ at, stage }` of the most urgent open clock over all rows, or null.
 * @param {Record<string, any>[] | null | undefined} rows
 */
function nextIncidentClock(rows) {
    /** @type {{ at: number; stage: 'early_warning' | 'customer_notice' | 'final_report' | 'authority'; } | null} */
    let best = null;
    for (const r of rows || []) {
        for (const c of INCIDENT_CLOCKS) {
            if (!r?.[c.due] || r[c.done]) continue;
            const t = new Date(r[c.due]).getTime();
            if (Number.isFinite(t) && (best == null || t < best.at)) best = { at: t, stage: c.stage };
        }
    }
    return best;
}

/**
 * Whole hours, rounded AWAY from zero — the rounding of the client's
 * shared/deadlineMath (`ceil(|ms| / unit)`), so the header pill, the rail
 * clock and the register row print the same number: 52.4 h left is "53 h",
 * 1.5 h late is "-2".
 * @param {number} ms
 */
function hoursLeft(ms) {
    const h = Math.ceil(Math.abs(ms) / 3600_000);
    return ms < 0 ? -h : h;
}
module.exports = { nextIncidentClock, hoursLeft };
