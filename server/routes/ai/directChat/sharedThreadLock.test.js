// @typecheck
/**
 * A shared project thread runs one AI turn at a time. The second sender gets
 * `turn_busy` with the name of the colleague who is asking Bee, so the chat can
 * say who it is instead of showing an interrupted answer.
 *
 * Run: cd server && node --test routes/ai/directChat/sharedThreadLock.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const fx = { acquired: false, users: /** @type {Record<string, any>} */ ({ u2: { id: 'u2', organizationId: 'org1', firstName: 'Anna', lastName: 'Visser' } }) };
const restore = installResolveStub({
    '../../../stores/agent/conversationAccess': { resolveConversationAccess: async () => ({ sharedScope: 'project', canPost: true, projectId: 'p1' }) },
    '../../../stores/conversationLockStore': { acquireTurn: async () => (fx.acquired ? { acquired: true } : { acquired: false, holder: { holderUserId: 'u2' } }) },
    '../../../stores/userStore': { getUser: async (/** @type {string} */ id) => fx.users[id] || null },
    './shared': { emitThreadEvent: async () => {} },
});
after(restore);

const { claimSharedThreadTurn } = require('./sharedThreadLock');

function turn() {
    /** @type {[string, any][]} */
    const sent = [];
    let ended = false;
    const t = /** @type {any} */ ({
        convId: 'c1', userId: 'u1', userOrgForTiers: 'org1',
        send: (/** @type {string} */ e, /** @type {any} */ d) => sent.push([e, d]),
        res: { end: () => { ended = true; } },
    });
    return { t, sent, ended: () => ended };
}

test('the second sender is told who is asking Bee, by name', async () => {
    fx.acquired = false;
    const { t, sent, ended } = turn();
    assert.equal(await claimSharedThreadTurn(t), false);
    assert.deepEqual(sent, [['turn_busy', { holderUserId: 'u2', holderName: 'Anna Visser', conversationId: 'c1' }]]);
    assert.equal(ended(), true);
});

test('a holder outside the reader\'s organisation stays unnamed', async () => {
    fx.acquired = false;
    fx.users.u2 = { ...fx.users.u2, organizationId: 'org2' };
    const { t, sent } = turn();
    await claimSharedThreadTurn(t);
    assert.equal(sent[0][1].holderName, null);
    fx.users.u2 = { ...fx.users.u2, organizationId: 'org1' };
});
