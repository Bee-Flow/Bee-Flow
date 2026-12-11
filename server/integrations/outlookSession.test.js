// @typecheck
/**
 * outlookSessionFor: a draft tool runs on a connection that may WRITE to the mailbox. The Microsoft login grants
 * Mail.Read and Mail.Send only; Mail.ReadWrite comes from Settings -> Connections, into the vault. So for
 * outlook_create_draft and outlook_reply_in_thread a login session without the write scope gives way to a vault
 * credential that has it, for the mailbox the tool will really write in (the triggering mail's in a mail run).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test integrations/outlookSession.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

/** @type {any} */
let vault = null;
// The vault read resolveMicrosoftSession makes (it reads getProviderAuth off the module at call time).
const automationAuth = require('../auth/automationAuth');
const realGetProviderAuth = automationAuth.getProviderAuth;
automationAuth.getProviderAuth = /** @type {any} */ (async () => vault);
const { outlookSessionFor } = require('./outlookSession');

test.after(() => { automationAuth.getProviderAuth = realGetProviderAuth; });
test.beforeEach(() => { vault = null; });

const login = (/** @type {string} */ scope) => ({ user: { id: 'u1' }, oauthProvider: 'microsoft', accessToken: 'login-at', oauthScope: scope });
const LOGIN_SCOPE = 'openid User.Read Mail.Read Mail.Send offline_access';

test('outlook_create_draft: a login session without Mail.ReadWrite gives way to the vault credential that has it', async () => {
    vault = { userId: 'u1', accessToken: 'vault-at', scope: `${LOGIN_SCOPE} Mail.ReadWrite` };
    const got = /** @type {any} */ (await outlookSessionFor({ body: 'x', to: 'a@example.com', subject: 's' }, { session: login(LOGIN_SCOPE), userId: 'u1' }, 'outlook_create_draft'));
    assert.strictEqual(got.accessToken, 'vault-at');
});

test('the vault is not used when it lacks the write scope too, nor for a read tool', async () => {
    vault = { userId: 'u1', accessToken: 'vault-at', scope: LOGIN_SCOPE };
    const session = login(LOGIN_SCOPE);
    assert.strictEqual(await outlookSessionFor({ body: 'x' }, { session, userId: 'u1' }, 'outlook_create_draft'), session);
    vault = { userId: 'u1', accessToken: 'vault-at', scope: `${LOGIN_SCOPE} Mail.ReadWrite` };
    assert.strictEqual(await outlookSessionFor({ query: 'x' }, { session, userId: 'u1' }, 'outlook_search'), session);
});

test('outlook_reply_in_thread in a mail run on a shared mailbox asks for Mail.ReadWrite.Shared on THAT mailbox', async () => {
    const mailTrigger = { provider: 'outlook', messageId: 'M1', threadId: 'C1', mailbox: 'team@example.com' };
    const session = login(`${LOGIN_SCOPE} Mail.ReadWrite Mail.Read.Shared Mail.Send.Shared`);
    vault = { userId: 'u1', accessToken: 'vault-at', scope: `${LOGIN_SCOPE} Mail.ReadWrite Mail.Read.Shared Mail.Send.Shared Mail.ReadWrite.Shared` };
    const got = /** @type {any} */ (await outlookSessionFor({ messageId: 'M1', body: 'x' }, { session, userId: 'u1', mailTrigger: /** @type {any} */ (mailTrigger) }, 'outlook_reply_in_thread'));
    assert.strictEqual(got.accessToken, 'vault-at', 'the own-mailbox write scope is not enough for the shared mailbox');
});

test('without the tool name nothing changes (the shared-mailbox rule only)', async () => {
    vault = { userId: 'u1', accessToken: 'vault-at', scope: `${LOGIN_SCOPE} Mail.ReadWrite` };
    const session = login(LOGIN_SCOPE);
    assert.strictEqual(await outlookSessionFor({ body: 'x' }, { session, userId: 'u1' }), session);
});
