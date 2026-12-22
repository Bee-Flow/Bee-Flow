// @typecheck strict

const complianceStore = require('../../stores/complianceStore');
const registry = require('../../compliance/registry');
const { forRegulation, computeScore } = require('../../compliance/score');
const { isCurrent } = require('../../compliance/selection');

const ISO = 'ISO27001';

/** @param {Record<string, any>[]} rows @param {import('../../compliance/selection').Selection} active */
function currentIsoRows(rows, active) {
    if (!active.has(ISO)) return [];
    return forRegulation(rows, ISO).filter((/** @type {Record<string, any>} */ row) => (
        row.evidence?.retired !== true && isCurrent(row, registry.get(row.check_id) || row, active)
    ));
}

/** @param {Record<string, any>[]} rows @param {import('../../compliance/selection').Selection} active */
function isoHistory(rows, active) {
    return rows.flatMap(row => {
        if (typeof row.iso_score !== 'number' || (Array.isArray(row.measured_regulations) && !row.measured_regulations.includes(ISO))) return [];
        return [{ captured_at: row.captured_at, score: row.iso_score,
            historical: !active.has(ISO) || (row.scope_revision ?? null) !== (active.scopeRevision ?? null) }];
    });
}

/** @param {string} orgId @param {import('../../compliance/selection').Selection} active */
async function loadIsoMeasurements(orgId, active) {
    const rows = active.has(ISO) ? await complianceStore.getLatestPerCheck(orgId, { onlyCurrent: true }) : [];
    return currentIsoRows(rows, active);
}

/** @param {Record<string, any>[]} latest @param {ReturnType<typeof isoHistory>} history @param {number} [now] */
function auditMeasurementInputs(latest, history, now = Date.now()) {
    const measured = latest.filter(row => ['pass', 'warn', 'fail'].includes(row.status));
    const oldestComparable = history.find(point => now - new Date(point.captured_at).getTime() >= 89 * 86_400_000);
    return {
        score_now: measured.length ? computeScore(measured).score : null,
        score_90d_ago: oldestComparable?.score ?? null,
        failing_checks: measured.length ? measured.filter(row => row.status === 'fail').length : null,
    };
}

module.exports = { currentIsoRows, isoHistory, loadIsoMeasurements, auditMeasurementInputs };
