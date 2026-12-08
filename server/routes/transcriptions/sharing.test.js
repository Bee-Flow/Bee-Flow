// @typecheck
/**
 * Route tests for sharing a meeting note with specific people
 * (routes/transcriptions/sharing.js), on the real router and a real Postgres
 * (the boot ladder's schema on PGlite):
 *
 *   - only the owner may change or search, a reader gets 403, a stranger 404;
 *   - only active colleagues of the note's organisation can be added;
 *   - a person newly added gets one bell notification that links to the note;
 *   - the answer names the people, never by e-mail address.
 *
 * Run: cd server && node --test routes/transcriptions/sharing.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { insertRow } = require('../../testUtils/pgliteSeed');

const pg = ladderPglite();
const { api } = h.routeUnderTest(test, '/api/transcriptions', () => require('./sharing'), { pg });

/** @param {string} id @param {Record<string, unknown>} [over] */
const user = (id, over = {}) => insertRow(pg, 'users', { id, username: id, organizationId: 'orgA', status: 'active', ...over });

test.before(async () => {
    await insertRow(pg, 'organizations', { id: 'orgA', name: 'A' });
    await insertRow(pg, 'organizations', { id: 'orgB', name: 'B' });
    await user('owner', { displayName: 'Olivia' });
    await user('ann', { displayName: 'Ann' });
    await user('bob', { username: 'bob@firm.test' });
    await user('left', { displayName: 'Left', status: 'inactive' });
    await user('stranger', { organizationId: 'orgB', displayName: 'Stranger' });
    await insertRow(pg, 'transcriptions', { id: 'n1', user_id: 'owner', title: 'Weekly', organization_id: 'orgA', shared_with: ['ann'] });
});

const as = (/** @type {string} */ id, org = 'orgA') => ({ id, organizationId: org, role: 'user' });
/** @param {string} who @param {unknown} body */
const patch = (who, body, org = 'orgA') => api.call('PATCH', '/api/transcriptions/n1/shared-with', { user: as(who, org), body });

test('the owner shares with a colleague; the answer names them without an e-mail address', async () => {
    const res = await patch('owner', { userIds: ['ann', 'bob'] });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.body, { sharedWith: ['ann', 'bob'], sharedWithPeople: [{ id: 'ann', name: 'Ann' }, { id: 'bob', name: 'bob' }] });
    const bells = await pg.query(`SELECT user_id, link FROM notifications ORDER BY user_id`);
    // Ann already had it: only Bob is told.
    assert.deepEqual(bells.rows, [{ user_id: 'bob', link: '/app/meetings/n1' }]);
});

test('someone outside the organisation, or no longer active, cannot be added', async () => {
    for (const id of ['stranger', 'left']) {
        const res = await patch('owner', { userIds: ['ann', id] });
        assert.equal(res.status, 400, `${id}: ${res.text}`);
        assert.equal(res.body.code, 'not_in_organisation');
    }
});

test('removing a person takes the access away at once', async () => {
    assert.equal((await patch('owner', { userIds: ['bob'] })).status, 200);
    const row = await pg.query(`SELECT shared_with FROM transcriptions WHERE id = 'n1'`);
    assert.deepEqual(/** @type {any} */ (row.rows[0]).shared_with, ['bob']);
});

test('a person who left stays on the list until the owner removes them, and does not block other changes', async () => {
    await insertRow(pg, 'transcriptions', { id: 'n2', user_id: 'owner', title: 'Retro', organization_id: 'orgA', shared_with: ['ann', 'left'] });
    const patch2 = (/** @type {unknown} */ body) => api.call('PATCH', '/api/transcriptions/n2/shared-with', { user: as('owner'), body });
    await pg.query(`DELETE FROM notifications`);
    const added = await patch2({ userIds: ['ann', 'left', 'bob'] });
    assert.equal(added.status, 200, added.text);
    assert.deepEqual(added.body.sharedWith, ['ann', 'left', 'bob']);
    const bells = await pg.query(`SELECT user_id FROM notifications WHERE link = '/app/meetings/n2'`);
    assert.deepEqual(bells.rows, [{ user_id: 'bob' }], 'only the new colleague is told');
    const removedOther = await patch2({ userIds: ['left'] });
    assert.equal(removedOther.status, 200, removedOther.text);
    const removedLeft = await patch2({ userIds: [] });
    assert.equal(removedLeft.status, 200, removedLeft.text);
    // Once removed, they cannot be put back.
    assert.equal((await patch2({ userIds: ['left'] })).status, 400);
});

test('a person it is shared with may read it but not change who else can', async () => {
    const res = await patch('bob', { userIds: [] });
    assert.equal(res.status, 403, res.text);
});

test('a stranger gets the same 404 as for a note that does not exist', async () => {
    assert.equal((await patch('stranger', { userIds: [] }, 'orgB')).status, 404);
    assert.equal((await api.call('GET', '/api/transcriptions/n1/principals?q=an', { user: as('stranger', 'orgB') })).status, 404);
});

test('the owner searches colleagues by name, never themself', async () => {
    const res = await api.call('GET', '/api/transcriptions/n1/principals?q=an', { user: as('owner') });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.body, { users: [{ id: 'ann', name: 'Ann' }] });
});
