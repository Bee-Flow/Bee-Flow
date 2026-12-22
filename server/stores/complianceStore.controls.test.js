const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');

const { close } = usePglitePool();
const store = require('./complianceStore');
before(() => store.initDB());
after(async () => { await close(); await require('../db').disconnectRedis(); });

test('the first controls change, scope and chained audit commit together', async () => {
    const orgId = 'controls-org';
    const initial = await store.getControls(orgId);
    assert.equal(initial.enabled, true);
    assert.equal(initial.scope_revision, null);
    const paused = await store.updateControls(orgId, 'approved-admin', current => {
        assert.equal(current.revision, initial.revision);
        return { enabled: false, choices: { gdpr: false }, draftChoices: {}, changed: { gdpr: false }, scopeChanged: true };
    });
    assert.equal(paused.enabled, false);
    assert.equal(paused.scope_revision, paused.revision);
    assert.ok(paused.scope_changed_at instanceof Date);
    assert.equal((await store.getControls('other-org')).enabled, true);
    const audit = await store.listEvidence(orgId, { subjectType: 'setting' });
    assert.equal(audit.length, 1);
    assert.equal(Number(audit[0].seq), 1);
    assert.equal(audit[0].payload.by, 'approved-admin');
    await assert.rejects(() => store.updateControls(orgId, 'approved-admin', () => { throw new Error('conflict'); }), /conflict/);
    assert.deepEqual(await store.getControls(orgId), paused);
    assert.equal((await store.listEvidence(orgId, { subjectType: 'setting' })).length, 1);
});

test('a rejected retention decision rolls back the entire settings patch', async () => {
    const orgId = 'retention-org';
    await store.saveSettings(orgId, { default_retention_days: 90, dpo_name: 'Original' });
    await assert.rejects(() => store.saveSettingsWithRetention(orgId, {
        memory_retention_enabled: true, dpo_name: 'Changed',
    }, current => {
        assert.equal(current.default_retention_days, 90);
        throw new Error('Confirmation missing');
    }), /Confirmation missing/);
    assert.equal((await store.getSettings(orgId)).memory_retention_enabled, false);
    assert.equal((await store.getSettings(orgId)).dpo_name, 'Original');
    assert.deepEqual(await store.listEvidence(orgId, { subjectType: 'setting' }), []);
});

test('a late result from an earlier scope cannot replace a current measurement', async () => {
    const orgId = 'result-org';
    const base = { organization_id: orgId, check_id: 'GDPR-shared', regulation: 'GDPR' };
    await store.recordCheckResult({ ...base, status: 'fail', measured_regulations: ['GDPR', 'AIA'] });
    const resume = await store.updateControls(orgId, 'approved-admin', () => ({
        enabled: true, choices: { gdpr: false }, draftChoices: {}, changed: { gdpr: false }, scopeChanged: true,
    }));
    assert.deepEqual(await store.getLatestPerCheck(orgId, { onlyCurrent: true }), []);
    await store.recordCheckResult({
        ...base, status: 'pass', scope_revision: resume.scope_revision, measured_regulations: ['AIA'],
    });
    await store.recordCheckResult({ ...base, status: 'warn', measured_regulations: ['GDPR', 'AIA'] });
    const latest = await store.getLatestPerCheck(orgId, { onlyCurrent: true });
    assert.equal(latest.length, 1);
    assert.equal(latest[0].status, 'pass');
    assert.deepEqual(latest[0].measured_regulations, ['AIA']);
    assert.equal((await store.getCheckHistory(orgId, base.check_id)).length, 3);
});
