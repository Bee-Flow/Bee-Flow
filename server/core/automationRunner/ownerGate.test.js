'use strict';
/** ownerRefusal: the owner gate executeAutomation asks. Run: node --test core/automationRunner/ownerGate.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { ownerRefusal } = require('./ownerGate.mts');

const isActiveAccount = (row) => !!row && (!row.status || row.status === 'active');
const deps = (row, entitled = true) => ({ getUser: async () => row, isMember: async () => false, isActiveAccount, hasCapability: async () => entitled });

test('an active, entitled owner may run', async () => {
    assert.equal(await ownerRefusal({ userId: 'u1', organizationId: 'o1' }, deps({ status: 'active', organizationId: 'o1' })), null);
});

test('a suspended owner is refused', async () => {
    assert.equal(await ownerRefusal({ userId: 'u1' }, deps({ status: 'suspended' })), 'inactive');
});

test('an owner whose organisation lost the capability is refused', async () => {
    let asked = null;
    const d = { ...deps({ status: 'active', organizationId: 'o1' }), hasCapability: async (cap, ctx) => { asked = [cap, ctx]; return false; } };
    assert.equal(await ownerRefusal({ userId: 'u1', organizationId: 'o1' }, d), 'not_entitled');
    assert.deepEqual(asked, ['automations', { userId: 'u1', orgId: 'o1' }]);
});

test('a stale row after erasure, a missing owner id and a failed lookup cannot start a run', async () => {
    assert.equal(await ownerRefusal({ userId: 'gone' }, deps(null)), 'inactive');
    assert.equal(await ownerRefusal({}, deps({ status: 'active' })), 'inactive');
    await assert.rejects(ownerRefusal({ userId: 'u' }, {
        ...deps(null), getUser: async () => { throw new Error('offline'); },
    }), /offline/);
});

test('a moved account must still have membership in the original organisation', async () => {
    const automation = { userId: 'u1', organizationId: 'first' };
    const moved = deps({ status: 'active', organizationId: 'second' });
    assert.equal(await ownerRefusal(automation, moved), 'not_entitled');
    assert.equal(await ownerRefusal(automation, {
        ...moved, isMember: async (id, org) => id === 'u1' && org === 'first',
    }), null);
});

test('on a legacy automation the current organisation governs capability checks', async () => {
    const d = deps({ status: 'active', organizationId: 'new-org' });
    assert.equal(await ownerRefusal({ userId: 'u1' }, {
        ...d, hasCapability: async (_, ctx) => ctx.orgId !== 'new-org',
    }), 'not_entitled');
});

test('erasing an owner deletes the automations keyed by them', () => {
    const { ERASURE_COVERAGE } = require('../../stores/user/erasureCoverage');
    assert.deepEqual({ ...ERASURE_COVERAGE.automations }, { mode: 'deleted', column: 'user_id' });
    assert.equal(ERASURE_COVERAGE.automation_schedules.mode, 'cascade');
    assert.equal(ERASURE_COVERAGE.automation_schedules.parent, 'automations');
});
