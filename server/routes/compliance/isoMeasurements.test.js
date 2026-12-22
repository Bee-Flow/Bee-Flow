// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');

const iso = { check_id: 'iso-check', regulation: 'ISO27001', status: 'fail', scope_revision: 'prior', run_at: '2026-03-01' };
const privacy = { check_id: 'privacy-check', regulation: 'GDPR', status: 'fail', scope_revision: 'current', run_at: '2026-03-30' };
const snapshots = [
    { overall_score: 9, iso_score: null, captured_at: '2026-01-01', measured_regulations: ['GDPR'] },
    { iso_score: 70, captured_at: '2026-01-02', measured_regulations: ['ISO27001'], scope_revision: 'prior' },
];
let clauseScope;
const store = require('../../stores/complianceStore');
const audits = require('../../stores/isoAuditStore');
mock.method(store, 'getLatestPerCheck', async () => [iso, privacy]);
mock.method(store, 'getScoreHistory', async () => snapshots);
mock.method(store, 'getSettings', async () => ({}));
mock.method(require('../../compliance/frameworkPolicy'), 'activeRegulations', async () => clauseScope);
mock.method(require('../../stores/soaStore'), 'getStats', async () => null);
mock.method(require('../../stores/ismsDocStore'), 'listDocs', async () => []);
mock.method(require('../../stores/riskStore'), 'listRisks', async () => []);
mock.method(audits, 'listAudits', async () => []);
mock.method(audits, 'listReviews', async () => []);
mock.method(audits, 'listNonconformities', async () => []);
after(async () => { mock.restoreAll(); await require('../../db').disconnectRedis(); });
const { loadIsoMeasurements, currentIsoRows, isoHistory, auditMeasurementInputs } = require('../../usecases/compliance/isoMeasurements');

const scope = (regulations, revision = 'current') => Object.assign(new Set(regulations), { scopeRevision: revision });

test('SoA and audit inputs ignore stale ISO checks and current GDPR-only results during a pause and after resume', async () => {
    for (const active of [scope(['GDPR']), scope(['GDPR', 'ISO27001'])]) {
        const latest = await loadIsoMeasurements('org', active);
        assert.deepEqual(latest, []);
        const history = isoHistory(snapshots, active);
        assert.deepEqual(history, [{ captured_at: '2026-01-02', score: 70, historical: true }]);
        assert.deepEqual(auditMeasurementInputs(latest, history, Date.parse('2026-04-01')), {
            score_now: null, score_90d_ago: 70, failing_checks: null,
        });
    }
});

test('ISO audit inputs use the measured framework, and exclude a retired or unmeasured row', () => {
    const active = scope(['GDPR', 'ISO27001']);
    const current = { ...iso, status: 'pass', scope_revision: 'current', measured_regulations: ['ISO27001'] };
    const rows = currentIsoRows([
        current, privacy, { ...current, status: 'fail', measured_regulations: ['GDPR'] },
        { ...current, status: 'fail', evidence: { retired: true } },
    ], active);
    assert.deepEqual(rows, [current]);
    assert.deepEqual(auditMeasurementInputs(rows, []), { score_now: 100, score_90d_ago: null, failing_checks: 0 });
});

test('clause conformity separates historical ISO snapshots from current operation', async () => {
    const { _buildClauseConformity } = require('./shared');
    for (const active of [scope(['GDPR']), scope(['GDPR', 'ISO27001'])]) {
        clauseScope = active;
        const clauses = await _buildClauseConformity('org');
        assert.deepEqual(clauses.find(row => row.clause === '8'), {
            clause: '8', title: 'Operation', status: 'not_recorded', evidence: [],
            gap: 'No ISO check runs recorded in the current assessment scope.',
        });
        assert.deepEqual(clauses.find(row => row.clause === '9').evidence, ['ISO score snapshots on record: 1 (1 historical).']);
    }
});
