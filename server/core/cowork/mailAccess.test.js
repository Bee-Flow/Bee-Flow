// The same access decision is used when offering, saving and using a mail trigger.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowedMailProviders, mayPollCoworkMail } = require('./mailAccess.mts');
const { OPEN_POLICY } = require('../entitlements/coworkPolicy.mts');

const connected = { accessToken: true };
const google = { ...connected, oauthProvider: 'google' };
const both = { ...google, automationProviders: { microsoft: connected } };
const gate = (apps) => ({ effectiveIntegrations: new Set(apps), isAppOn: (id) => apps.includes(id) });
const rights = (apps, over = {}) => ({ gate: async () => gate(apps), policy: async () => ({ ...OPEN_POLICY, ...over }) });

test('an allowed app is never a substitute for a named connection', async () => {
    const all = rights(['gmail', 'outlook']);
    assert.deepEqual(await allowedMailProviders('u', null, all), []);
    assert.deepEqual(await allowedMailProviders('u', connected, all), []);
    assert.deepEqual(await allowedMailProviders('u', google, all), ['gmail']);
    assert.deepEqual(await allowedMailProviders('u', both, all), ['gmail', 'msgraph']);
});

test('both the owner and the organisation must allow the specific mailbox app', async () => {
    assert.deepEqual(await allowedMailProviders('u', both, rights(['gmail'])), ['gmail']);
    assert.deepEqual(await allowedMailProviders('u', both, rights(['gmail', 'outlook'], { unattendedApps: ['gmail'] })), ['gmail']);
    assert.deepEqual(await allowedMailProviders('u', both, rights(['outlook-readonly'], { unattendedApps: ['outlook'] })), []);
    assert.deepEqual(await allowedMailProviders('u', both, rights(['outlook-readonly'])), ['msgraph']);
    assert.deepEqual(await allowedMailProviders('u', both, rights(['gmail'], { readOnly: true })), []);
});

test('a failed or degraded check cannot expose mailboxes', async () => {
    const deps = rights(['outlook']);
    const offline = async () => { throw new Error('offline'); };
    assert.deepEqual(await allowedMailProviders('u', both, { ...deps, policy: offline }), []);
    assert.deepEqual(await allowedMailProviders('u', both, { ...deps, gate: offline }), []);
    assert.deepEqual(await allowedMailProviders('u', both, { ...deps, gate: async () => ({ isAppOn: () => true, effectiveIntegrations: null }) }), []);
});

test('polling an old Cowork subscription cannot use a different account', async () => {
    const sub = { provider: 'msgraph', eventType: 'mail.new', userId: 'owner', coworkScheduleId: 'inbox' };
    assert.equal(await mayPollCoworkMail(sub, {}), false);
    assert.equal(await mayPollCoworkMail({ ...sub, coworkScheduleId: null }, {}), true);
    assert.equal(await mayPollCoworkMail({ ...sub, eventType: 'file.created' }, {}), true);
});
