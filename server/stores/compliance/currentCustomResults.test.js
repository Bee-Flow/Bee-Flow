// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');

const updated_at = '2026-02-01';
const active = { id: 'f1', code: 'ACTIVE', status: 'active', updated_at };
const checked = { id: 'current-id', ref: '1', updated_at };
const catalogue = require('../customFrameworkStore');
mock.method(catalogue, 'listFrameworks', async orgId => orgId === 'org-a' ? [
    active, { ...active, id: 'f2', code: 'ARCHIVED', status: 'archived' }, { ...active, id: 'f3', code: 'DRAFT', status: 'draft' },
] : []);
mock.method(catalogue, 'listChecks', async (_orgId, fwId) =>
    fwId === 'f1' ? [checked] : assert.fail('inactive definitions must not be read'));
after(async () => { mock.restoreAll(); await require('../../db').disconnectRedis(); });
const { createChecks } = require('./checks');

test('current store reads drop archived, draft, deleted, edited and cross-organisation custom rows while history keeps them', async () => {
    const row = { regulation: 'CUSTOM', framework_code: 'ACTIVE', check_id: 'CUSTOM-ACTIVE-1',
        evidence: { custom_check_row_id: checked.id }, run_at: '2026-02-02' };
    const builtin = { check_id: 'gdpr', regulation: 'GDPR' };
    const results = [builtin, row,
        { ...row, framework_code: 'DRAFT' }, { ...row, framework_code: 'ARCHIVED' },
        { ...row, evidence: { custom_check_row_id: 'deleted-id' } }, { ...row, run_at: '2026-01-02' }];
    const store = createChecks({ initDB: async () => {}, getAll: async () => results });
    assert.deepEqual(await store.getLatestPerCheck('org-a', { onlyCurrent: true }), [builtin, row]);
    assert.deepEqual(await store.getLatestPerCheck('org-a', { onlyCurrent: true, includeEvidence: true }), [builtin, row]);
    assert.deepEqual(await store.getLatestPerCheck('org-b', { onlyCurrent: true }), [builtin]);
    assert.deepEqual(await store.getLatestPerCheck('org-a'), results);
});
