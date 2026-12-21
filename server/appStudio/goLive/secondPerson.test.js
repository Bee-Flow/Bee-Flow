'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setAppBuilderResolver, askSecondPerson, secondAcks, MAX_APPROVAL_LINES } = require('./secondPerson.mts');

const app = { id: 'draft', userId: 'owner', organizationId: 'team' };
const lines = Array.from({ length: MAX_APPROVAL_LINES }, (_, i) => ({ key: `key${i}`, text: `Change ${i}` }));
const keys = lines.map(line => line.key);
const input = { subject: 'verified', codes: {}, keys, lines };

function approvers(t) {
    setAppBuilderResolver(async () => ['owner', 'builder']);
    t.after(() => setAppBuilderResolver(null));
}

test('every line in one request is described and the stored keys are exactly those lines', async t => {
    approvers(t);
    const made = [];
    const port = { createApproval: async row => { made.push(row); return { id: 'a' }; } };
    const ask = data => askSecondPerson(app, 'owner', data, port);
    assert.equal((await ask(input)).ok, true);
    assert.deepEqual(made[0].context.keys, keys);
    assert.deepEqual(made[0].context.lines, lines);
    assert.deepEqual(made[0].detailsMd.split('\n').slice(0, MAX_APPROVAL_LINES), lines.map(line => `- ${line.text}`));
    const extra = { key: 'extra', text: 'Extra change' };
    assert.equal((await ask({ ...input, keys: [...keys, extra.key], lines: [...lines, extra] })).ok, false);
    assert.equal((await ask({ ...input, keys: [...keys, extra.key] })).ok, false);
    assert.equal((await ask({ ...input, lines: [] })).ok, false);
    assert.equal(made.length, 1);
});

test('only the lines shown by older approvals count, even if they stored more keys', async t => {
    approvers(t);
    const approval = context => ({ status: 'approved', requestedBy: 'owner', decidedBy: 'builder', context });
    const port = { listApprovals: async () => [
        approval({ ...input, keys: [...keys, 'hidden'] }),
        approval({ ...input, keys: ['incomplete'], lines: [] }),
        approval({ ...input, keys: ['blank'], lines: [{ key: 'blank', text: '  ' }] }),
        approval({ ...input, keys: ['other'], lines: [{ key: 'different', text: 'Different line' }] }),
    ] };
    assert.deepEqual(await secondAcks(app, 'verified', 'owner', port), keys);
    assert.deepEqual(await secondAcks(app, 'stale', 'owner', port), []);
});
