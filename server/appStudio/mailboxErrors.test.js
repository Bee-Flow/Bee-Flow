/**
 * A mail provider's refusal as one plain sentence: never the provider's JSON.
 *
 * Run: cd server && node --test appStudio/mailboxErrors.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { classifyMailboxError, connectorErrorBody, providerCodeOf } = require('./mailboxErrors.mts');

const SHARED = { provider: 'outlook', mode: 'shared', address: 'team@acme.nl', folder: 'Beeflow' };

/** A Graph failure the way graphFetchFromTokens throws it. */
function graphError(status, code) {
    const body = JSON.stringify({ error: { code, message: 'Id is malformed.', innererror: { message: 'Exchange service returned error' } } });
    return Object.assign(new Error(`Graph API ${status}: ${body}`), { status, graphCode: code });
}

/** A Gmail failure the way googleapis throws it. */
function gmailError(status, reason, message) {
    return Object.assign(new Error(message), { status, response: { status }, config: {}, errors: [{ reason, message }] });
}

const noJson = (e) => !String(e.message).includes('{') && !String(e.message).includes('innererror');

test('the reported failure: a malformed folder id is "no folder called …", in plain words', () => {
    const e = classifyMailboxError(graphError(400, 'ErrorInvalidIdMalformed'), SHARED);
    assert.strictEqual(e.code, 'folder_not_found');
    assert.strictEqual(e.status, 404);
    assert.strictEqual(e.folder, 'Beeflow');
    assert.strictEqual(e.providerCode, 'ErrorInvalidIdMalformed');
    assert.match(e.message, /There is no folder called "Beeflow"/);
    assert.ok(noJson(e));
});

test('a shared mailbox that does not exist', () => {
    const e = classifyMailboxError(graphError(404, 'ErrorNonExistentMailbox'), SHARED);
    assert.strictEqual(e.code, 'mailbox_not_found');
    assert.match(e.message, /team@acme\.nl/);
    assert.ok(noJson(e));
});

test('no access to the shared mailbox names Full Access and the shared permission', () => {
    const e = classifyMailboxError(graphError(403, 'ErrorAccessDenied'), SHARED);
    assert.strictEqual(e.code, 'shared_mailbox_denied');
    assert.strictEqual(e.providerCode, 'ErrorAccessDenied');
});

test('a missing permission on the own mailbox says to reconnect in Settings → Connections', () => {
    for (const [err, connector] of [
        [graphError(403, 'ErrorAccessDenied'), { provider: 'outlook', mode: 'personal' }],
        [gmailError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.'), { provider: 'gmail' }],
    ]) {
        const e = classifyMailboxError(err, connector);
        assert.strictEqual(e.code, 'mailbox_permission_missing');
        assert.match(e.message, /Settings → Connections/);
    }
});

test('an expired sign-in asks for a reconnect and names the provider', () => {
    const e = classifyMailboxError(graphError(401, 'InvalidAuthenticationToken'), SHARED);
    assert.strictEqual(e.code, 'connection_required');
    assert.strictEqual(e.provider, 'outlook');
});

test('throttling, from either provider', () => {
    assert.strictEqual(classifyMailboxError(graphError(429, 'ApplicationThrottled'), SHARED).code, 'mailbox_throttled');
    assert.strictEqual(classifyMailboxError(gmailError(429, 'rateLimitExceeded', 'Rate limit'), { provider: 'gmail' }).code, 'mailbox_throttled');
});

test('a Gmail label that does not exist', () => {
    const e = classifyMailboxError(gmailError(400, 'invalidArgument', 'Invalid label: BEEFLOW'), { provider: 'gmail', folder: 'Beeflow' });
    assert.strictEqual(e.code, 'folder_not_found');
    assert.strictEqual(e.providerCode, 'invalidArgument');
});

test('anything else: a plain sentence, the provider code kept apart', () => {
    const e = classifyMailboxError(graphError(500, 'ErrorInternalServerError'), SHARED);
    assert.strictEqual(e.code, 'connector_failed');
    assert.strictEqual(e.providerCode, 'ErrorInternalServerError');
    assert.ok(noJson(e));
});

test('our own folder_not_found passes through with its list of folders', () => {
    const own = Object.assign(new Error('There is no folder called "X" in this mailbox. Folders there: Inbox.'), {
        status: 404, code: 'folder_not_found', folder: 'X', folders: ['Inbox'],
    });
    assert.strictEqual(classifyMailboxError(own, SHARED), own);
});

test('the answer body: folder names only for the owner', () => {
    const own = Object.assign(new Error('There is no folder called "X" in this mailbox. Folders there: Private.'), {
        status: 404, code: 'folder_not_found', folder: 'X', folders: ['Private'],
    });
    assert.deepStrictEqual(connectorErrorBody(own, { owner: true }).folders, ['Private']);
    const viewer = connectorErrorBody(own, { owner: false });
    assert.strictEqual(viewer.folders, undefined);
    assert.ok(!String(viewer.error).includes('Private'));
});

test('providerCodeOf falls back to the HTTP status', () => {
    assert.strictEqual(providerCodeOf(Object.assign(new Error('x'), { status: 503, graphCode: null })), 'HTTP 503');
    assert.strictEqual(providerCodeOf(new Error('socket hang up')), null);
});
