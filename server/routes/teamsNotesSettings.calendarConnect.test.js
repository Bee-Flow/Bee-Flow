'use strict';
/**
 * GET /api/teams-notes-settings/user/me tells Meetings > Upcoming what a member
 * can do without a connected calendar: whether this installation has a
 * Microsoft app (`connection.microsoftConfigured`), and otherwise whom to ask
 * (`adminName`: a name only, never an address).
 *
 * Run: cd server && node --test routes/teamsNotesSettings.calendarConnect.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'teams-notes-connect-test-session-secret-0123456789';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'teams-notes-connect-test-master-key-0123456789abcdef';

const { usePglitePool } = require('../testUtils/pglitePool');
const { close: closePg } = usePglitePool();
const h = require('../testUtils/routeHarness');

const AMY = { id: 'u-amy', username: 'amy', email: 'amy@fixture.test', organizationId: 'org-a', role: 'user', orgRole: 'member', groups: [] };
const BOB = { id: 'u-bob', username: 'bob', email: 'bob@fixture.test', organizationId: 'org-b', role: 'user', orgRole: 'member', groups: [] };

let api;

before(async () => {
    const userStore = require('../stores/userStore');
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-a', name: 'org-a' }, { autoGrantTrial: false });
    await userStore.createOrganization({ id: 'org-b', name: 'org-b' }, { autoGrantTrial: false });
    await userStore.createUser({ ...AMY, passwordHash: 'x' });
    await userStore.createUser({ ...BOB, passwordHash: 'x' });
    await userStore.createUser({
        id: 'u-ilse', username: 'ilse', displayName: 'Ilse Verbeek', email: 'ilse@fixture.test',
        organizationId: 'org-a', role: 'user', orgRole: 'org_admin', groups: [], passwordHash: 'x',
    });
    api = h.serve('/api/teams-notes-settings', require('./teamsNotesSettings'), { user: AMY });
}, { timeout: 120_000 });

after(async () => {
    await api.close();
    await closePg();
});

const get = async (user) => {
    const res = await api.call('GET', '/api/teams-notes-settings/user/me', { user });
    assert.equal(res.status, 200, res.text);
    return res.body;
};

test('names an administrator of the caller\'s own organisation, by name only', async () => {
    const body = await get(AMY);
    assert.equal(body.adminName, 'Ilse Verbeek');
    assert.equal(typeof body.connection.microsoftConfigured, 'boolean');
    assert.ok(!JSON.stringify(body).includes('ilse@fixture.test'), 'no e-mail address');
});

test('no administrator in the organisation: null, never one of another organisation', async () => {
    const body = await get(BOB);
    assert.equal(body.adminName, null);
});
