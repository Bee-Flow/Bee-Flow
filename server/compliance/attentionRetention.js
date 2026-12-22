// @typecheck strict
const RETENTION_HEARTBEAT_CHECKS = ['GDPR-Art5-1-e-storage-limitation', 'ISO27001-A.8.10-deletion'];
const HEARTBEAT_LIMIT_MS = 26 * 60 * 60 * 1000;

/** @typedef {{check_id: string, run_at?: string | Date, evidence?: { heartbeat?: string | null, heartbeat_age_hours?: number | null }}} HeartbeatRow */

/** @param {HeartbeatRow | undefined} row */
function isOverdue(row) {
    const evidence = row?.evidence;
    if (!evidence || !Object.hasOwn(evidence, 'heartbeat')) return false;
    if (evidence.heartbeat === null) return true;
    if (!evidence.heartbeat || !row?.run_at) return false;
    return new Date(row.run_at).getTime() - Date.parse(evidence.heartbeat) >= HEARTBEAT_LIMIT_MS;
}

/**
 * @param {{code: string, meta: {frameworks: {regulation: string, ref: string}[], related_check_ids?: string[]}}[]} items
 * @param {HeartbeatRow[]} latest
 */
function groupRetentionHeartbeat(items, latest) {
    const matches = RETENTION_HEARTBEAT_CHECKS.map(id => items.findIndex(item => item.code === id));
    if (matches.some(index => index < 0)) return;
    const evidence = RETENTION_HEARTBEAT_CHECKS.map(id => latest.find(row => row.check_id === id));
    if (!evidence.every(isOverdue) || evidence[0]?.evidence?.heartbeat !== evidence[1]?.evidence?.heartbeat) return;
    const [first, second] = matches.map(index => items[index]);
    first.meta.frameworks = [...first.meta.frameworks, ...second.meta.frameworks];
    first.meta.related_check_ids = [...RETENTION_HEARTBEAT_CHECKS];
    items.splice(matches[1], 1);
}

module.exports = { groupRetentionHeartbeat };
