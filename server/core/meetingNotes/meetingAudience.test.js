// @typecheck
'use strict';
/**
 * The people a meeting note is shared with, as the screen and the route need
 * them: names for the owner (never e-mail addresses), "shared with you by" for
 * a reader, only organisation members written, and a bell per new person.
 *
 * Run: cd server && node --test core/meetingNotes/meetingAudience.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { describeAudience, cleanSharedWith, notifySharedWith } = require('./meetingAudience.mts');

const people = { ann: 'Ann', bob: 'Bob', owner: 'Olivia' };
const deps = {
    /** @param {string} orgId @param {readonly string[]} ids */
    namesByIds: async (orgId, ids) => (orgId === 'org1' ? ids.filter((id) => id in people).map((id) => ({ id, name: people[/** @type {'ann'} */ (id)] })) : []),
};

test('the owner sees who the note is shared with, by name', async () => {
    const view = await describeAudience({ isOwner: true, ownerId: 'owner', organizationId: 'org1', sharedWith: ['ann', 'bob', 'ann'] }, 'owner', deps);
    assert.deepEqual(view.sharedWithPeople, [{ id: 'ann', name: 'Ann' }, { id: 'bob', name: 'Bob' }]);
    assert.deepEqual(view.sharedWith, ['ann', 'bob']);
});

test('a reader sees who shared it and that it is shared with them, not the list', async () => {
    const view = await describeAudience({ isOwner: false, ownerId: 'owner', organizationId: 'org1', sharedWith: ['ann', 'bob'] }, 'ann', deps);
    assert.deepEqual(view, { sharedWith: [], sharedBy: { name: 'Olivia' }, sharedWithYou: true });
});

test('only active members of the note\'s organisation can be written, never the owner', async () => {
    const out = await cleanSharedWith({ orgId: 'org1', ownerId: 'owner', requested: ['ann', 'owner', 'stranger', 'ann'] }, deps);
    assert.deepEqual(out, { ids: ['ann'], refused: ['stranger'] });
});

test('someone already on the list who left keeps the grant until the owner removes them; nobody new is added that way', async () => {
    // The owner's list still shows them (describeAudience), and the dialog sends the whole list on every change.
    const kept = await cleanSharedWith({ orgId: 'org1', ownerId: 'owner', requested: ['ann', 'left', 'bob'], current: ['ann', 'left'] }, deps);
    assert.deepEqual(kept, { ids: ['ann', 'left', 'bob'], refused: [] });
    const fresh = await cleanSharedWith({ orgId: 'org1', ownerId: 'owner', requested: ['ann', 'left'], current: ['ann'] }, deps);
    assert.deepEqual(fresh, { ids: ['ann'], refused: ['left'] });
});

test('each new person gets one bell, the owner none, and a failure does not stop the rest', async () => {
    /** @type {any[]} */
    const sent = [];
    const told = await notifySharedWith({ noteId: 'n1', title: 'Weekly', ownerId: 'owner', ownerName: 'Olivia', userIds: ['ann', 'owner', 'bob'] }, {
        createNotification: async (n) => { if (n.userId === 'ann') throw new Error('down'); sent.push(n); },
        renderText: async (userId, vars) => ({ title: `${vars.owner} shared ${vars.title}`, message: '' }),
        meetingPath: (id) => `/app/meetings/${id}`,
    });
    assert.equal(told, 1);
    assert.deepEqual(sent, [{ userId: 'bob', category: 'info', title: 'Olivia shared Weekly', message: '', link: '/app/meetings/n1' }]);
});
