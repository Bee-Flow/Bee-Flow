const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupRetentionHeartbeat } = require('./attentionRetention');
const ids = ['GDPR-Art5-1-e-storage-limitation', 'ISO27001-A.8.10-deletion'];

const actions = () => ids.map((code, index) => ({
    code, meta: { frameworks: [{ regulation: ['GDPR', 'ISO27001'][index], ref: ['5', 'A.8.10'][index] }] },
}));
const rows = stamp => ids.map(check_id => ({
    check_id, run_at: stamp, evidence: { heartbeat: '2026-01-01T00:00:00Z', heartbeat_age_hours: 26 },
}));

test('groups the same overdue heartbeat and retains both references', () => {
    const items = actions();
    groupRetentionHeartbeat(items, rows('2026-01-02T03:00:00Z'));
    assert.equal(items.length, 1);
    assert.deepEqual(items[0].meta.related_check_ids, ids);
    assert.deepEqual(items[0].meta.frameworks.map(ref => ref.regulation), ['GDPR', 'ISO27001']);
});

test('rounding to 26 hours does not merge unrelated findings', () => {
    const items = actions();
    groupRetentionHeartbeat(items, rows('2026-01-02T01:58:00Z'));
    assert.equal(items.length, 2);
});
