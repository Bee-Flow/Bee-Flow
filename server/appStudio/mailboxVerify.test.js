/**
 * "Check access": the mailbox, and the folder or label the connector names.
 *
 * Run: cd server && node --test appStudio/mailboxVerify.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { verifyMailboxConnector } = require('./mailboxVerify.mts');
const { folderNotFound } = require('../services/email/mailFolders.mts');

const APP = { id: 'app1', userId: 'owner' };
const SHARED = { id: 'c1', kind: 'mailbox', provider: 'outlook', mode: 'shared', address: 'team@acme.nl', folder: 'Beeflow' };

function deps({ probe = { ok: true, reason: null }, folder = async () => 'AAbee' } = {}) {
    const calls = [];
    return {
        calls,
        deps: {
            resolveMailboxIdentity: async (connector) => ({
                provider: connector.provider, tokens: {}, onRefresh: null,
                mailbox: { mode: connector.mode, address: connector.mode === 'shared' ? connector.address : 'me@acme.nl', sharedMode: 'delegated_mailbox' },
            }),
            probeSharedAccess: async () => probe,
            resolveFolder: async (args) => { calls.push(args); return folder(args); },
        },
    };
}

test('a shared mailbox and its folder are both reachable', async () => {
    const d = deps();
    const { status, body } = await verifyMailboxConnector(APP, SHARED, d.deps);
    assert.strictEqual(status, 200);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.folder, 'Beeflow');
    assert.strictEqual(d.calls[0].mailbox.address, 'team@acme.nl', 'the folder is looked up in the shared mailbox');
});

test('a folder that does not exist: not ok, with the names that do', async () => {
    const d = deps({ folder: async () => { throw folderNotFound('Beeflow', ['Inbox', 'Archive']); } });
    const { body } = await verifyMailboxConnector(APP, SHARED, d.deps);
    assert.strictEqual(body.ok, false);
    assert.strictEqual(body.reason, 'folder_not_found');
    assert.deepStrictEqual(body.folders, ['Inbox', 'Archive']);
    assert.match(body.hint, /no folder called "Beeflow"/);
});

test('no access to the shared mailbox stops before the folder is looked up', async () => {
    const d = deps({ probe: { ok: false, reason: 'shared_mailbox_denied' } });
    const { body } = await verifyMailboxConnector(APP, SHARED, d.deps);
    assert.strictEqual(body.ok, false);
    assert.strictEqual(body.reason, 'shared_mailbox_denied');
    assert.strictEqual(d.calls.length, 0);
});

test('a provider refusal on the folder lookup is a plain sentence, never its JSON', async () => {
    const graph = Object.assign(new Error('Graph API 500: {"error":{"code":"ErrorInternalServerError"}}'), { status: 500, graphCode: 'ErrorInternalServerError' });
    const d = deps({ folder: async () => { throw graph; } });
    const { body } = await verifyMailboxConnector(APP, SHARED, d.deps);
    assert.strictEqual(body.reason, 'connector_failed');
    assert.strictEqual(body.providerCode, 'ErrorInternalServerError');
    assert.ok(!String(body.hint).includes('{'));
});

test('a connection that is missing answers 409 with the provider', async () => {
    const d = deps();
    d.deps.resolveMailboxIdentity = async () => { throw Object.assign(new Error('Connect Outlook first'), { status: 409, code: 'connection_required', provider: 'outlook' }); };
    const { status, body } = await verifyMailboxConnector(APP, SHARED, d.deps);
    assert.strictEqual(status, 409);
    assert.strictEqual(body.code, 'connection_required');
});
