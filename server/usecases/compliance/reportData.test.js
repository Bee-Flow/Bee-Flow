// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { historicalFrameworkScores, reportData } = require('./reportData');

test('each unmeasured framework keeps its own last dated authorised score', () => {
    const historic = historicalFrameworkScores([
        { historical: true, captured_at: '2026-01-01', scores: { gdpr: 72, aia: 40 } },
        { historical: true, captured_at: '2026-01-02', scores: { aia: 54 } },
        { historical: false, captured_at: '2026-01-03', scores: { iso27001: 31 } },
    ], { aia: { score: 70 }, iso27001: null });
    assert.deepEqual(historic, { gdpr: { score: 72, captured_at: '2026-01-01' } });
});

test('the same report preserves shared, optional and custom measurements in the licensed scope', async () => {
    const registry = require('../../compliance/registry');
    registry.register({
        id: 'TEST-report-shared', regulation: 'GDPR', article: '35',
        frameworks: [{ regulation: 'AIA', ref: 'Art. 26(9)' }],
        evaluate: async () => ({ status: 'pass' }),
    });
    try {
        const runAt = '2026-01-03T08:00:00Z';
        const rows = [
            { check_id: 'TEST-report-shared', regulation: 'GDPR', measured_regulations: ['AIA'], status: 'pass', scope_id: 'project_chat:a', run_at: runAt, evidence_hash: 'abc' },
            { check_id: 'NIS2-test', regulation: 'NIS2', status: 'warn', run_at: runAt },
            { check_id: 'CUSTOM-demo', regulation: 'CUSTOM', status: 'fail', run_at: runAt, evidence: { mode: 'attestation' } },
        ];
        const data = reportData({
            latest: rows, active: new Set(['AIA', 'NIS2', 'CUSTOM']), orgName: 'Meridian',
            history: [{ historical: true, captured_at: '2026-01-02T08:00:00Z', scores: { gdpr: 72 } }],
        });
        assert.equal(data.overall.total, 3);
        assert.equal(data.frameworkScores.aia.score, 100);
        assert.equal(data.frameworkScores.custom.score, 0);
        assert.equal(data.frameworkScores.gdpr, undefined);
        assert.deepEqual(data.rows[0].refs, [{ regulation: 'AIA', ref: 'Art. 26(9)' }]);
        assert.equal(data.rows[0].evidence_hash, 'abc');
        assert.equal(data.rows[0].run_at, runAt);
        assert.deepEqual(data.rows.map(row => row.verification), ['automated', 'unknown', 'attestation']);
        assert.equal(data.verificationSummary.automated.total, 1);
        assert.equal(data.historicalFrameworks.gdpr.score, 72);
        const pdf = await require('../../utils/compliancePdf').buildComplianceReport(data);
        assert.equal(pdf.buffer.subarray(0, 4).toString(), '%PDF');
        assert.match(pdf.hash, /^[a-f0-9]{64}$/);
    } finally { registry._unregister('TEST-report-shared'); }
});
after(async () => { await require('../../db').disconnectRedis(); });
