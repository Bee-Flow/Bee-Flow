'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sharePointAccess, sharePointSession } = require('./sharePointScope.mts');

test('only complete Graph scope names count as site access', () => {
    for (const scope of [undefined, '', 'Files.ReadWrite', 'Sites.Read.All.More', 'https://other.example/Sites.Read.All']) {
        assert.equal(sharePointAccess(scope), null);
    }
    assert.equal(sharePointAccess('User.Read https://graph.microsoft.com/sites.read.all'), 'read');
    assert.equal(sharePointAccess('Sites.Read.All Sites.ReadWrite.All'), 'write');
});

test('tool and poller access needs a Microsoft credential with the required grant', async () => {
    const login = { oauthProvider: 'google', accessToken: 'value', oauthScope: 'Sites.ReadWrite.All' };
    const connected = { ...login, oauthProvider: 'microsoft', oauthScope: 'Sites.Read.All' };
    assert.equal(await sharePointSession(async () => login, login, 'u'), null);
    assert.equal(await sharePointSession(async () => connected, login, 'u', true), null);
    assert.equal(await sharePointSession(async () => ({ ...connected, accessToken: null }), login, 'u'), null);
    const resolve = async (session, user, { scopeSatisfies }) => {
        assert.equal(user, 'u');
        assert.equal(session, login);
        assert.equal(scopeSatisfies('Sites.Read.All'), false);
        assert.equal(scopeSatisfies('Sites.ReadWrite.All'), true);
        return { ...connected, oauthScope: 'Sites.ReadWrite.All' };
    };
    assert.equal((await sharePointSession(resolve, login, 'u', true)).grant, 'write');
});
