// @typecheck
/**
 * GET /agents/all as the agent builder's list: a colleague's unpublished draft
 * is reduced to its name and owner for anyone who may not change it, and
 * stays whole for an organisation admin. The caller's own agents always stay
 * whole. The reduced rows are listed only on request (`?restricted=1`, the
 * builder's overview), so no picker offers them.
 *
 * The harness and the users are those of published.orgScope.test.js
 * (orgScope.testkit.js): annA is an organisation admin of A, memberA a member
 * of A without an admin role.
 *
 * Run: cd server && node --test routes/agents/published.buildRights.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');

const fx = require('./orgScope.testkit');

const { db, api, agentStore, userStore, swaps } = fx.boot(() => require('./published'));

const DRAFT = {
    id: 'd1', name: 'Contract reviewer', organization_id: 'orgA', owner_id: 'colleague', is_published: 0,
    system_prompt: 'draft instructions', config: { knowledge_base_ids: ['kb1'] },
};
const OWN = { id: 'm1', name: 'My helper', organization_id: 'orgA', owner_id: 'memberA', is_published: 0, system_prompt: 'mine', config: {} };

test.before(async () => {
    await db.settle();
    fx.swapUserStore(swaps, userStore);
    swaps.swap(userStore, 'getUserAvatarsByIds', async (/** @type {string[]} */ ids) => ids.map((id) => ({ id, displayName: 'Sam Colleague', username: 'sam@acme.example' })));
    swaps.swap(agentStore, 'getAllAgents', async () => [DRAFT, OWN].map((a) => ({ ...a, config: { ...a.config } })));
    swaps.swap(agentStore, 'getAgentChatStats', async () => new Map());
});
test.after(async () => {
    swaps.restore();
    await api.close();
});

/** @param {string} who @param {string} [query] */
async function rowsFor(who, query = '?restricted=1') {
    const res = await api.call('GET', `/agents/all${query}`, { user: fx.USERS[who] });
    assert.strictEqual(res.status, 200, res.text);
    return Object.fromEntries(res.body.map((/** @type {any} */ a) => [a.id, a]));
}

test('a member sees a colleague\'s draft as name and owner only, and their own agent whole', async () => {
    const byId = await rowsFor('memberA');
    assert.deepStrictEqual(byId.d1, {
        id: 'd1', name: 'Contract reviewer', owner_id: 'colleague', owner_name: 'Sam Colleague',
        organization_id: 'orgA', organizationId: 'orgA', organizationName: 'Organisation A',
        is_published: false, can_edit: false, restricted: true,
    });
    assert.strictEqual(byId.m1.system_prompt, 'mine');
    assert.strictEqual(byId.m1.can_edit, true);
    assert.strictEqual(byId.m1.restricted, undefined);
});

test('without restricted=1 the rows the caller cannot open are left out', async () => {
    const byId = await rowsFor('memberA', '');
    assert.deepStrictEqual(Object.keys(byId), ['m1']);
});

test('an organisation admin sees the colleague\'s draft whole and may change it', async () => {
    const byId = await rowsFor('annA');
    assert.strictEqual(byId.d1.system_prompt, 'draft instructions');
    assert.deepStrictEqual(byId.d1.config.knowledge_base_ids, ['kb1']);
    assert.strictEqual(byId.d1.can_edit, true);
    assert.strictEqual(byId.d1.restricted, undefined);
});
