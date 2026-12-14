'use strict';

/**
 * PUT /api/languages/user/locale (routes/ownLanguage.mts): the signed-in person saves the language they read
 * in on their own account, so what the server writes to them follows it. Only the caller's own row is written,
 * only a language the install offers is taken, and the body names nothing else.
 */
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { makeOwnLanguageRouter } = require('./ownLanguage.mts');
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

function serve() {
    const written = [];
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.session = { user: { id: 'm7', role: 'user', organizationId: 'org1' } }; next(); });
    app.use('/api/languages', makeOwnLanguageRouter({
        requireAuth: (_req, _res, next) => next(),
        availableLocales: async () => [{ code: 'en', name: 'English', isDefault: true }, { code: 'nl', name: 'Nederlands' }],
        saveLocale: async (userId, locale) => { written.push([userId, locale]); },
    }));
    app.use(terminalErrorHandler);
    const server = app.listen(0);
    const put = async (body) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/languages/user/locale`, {
            method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
    };
    return { put, written, close: () => server.close() };
}

test('a signed-in person saves the language they read in on their own account', async () => {
    const s = serve();
    try {
        const res = await s.put({ locale: 'nl' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { locale: 'nl' });
        assert.deepEqual(s.written, [['m7', 'nl']], 'only the caller\'s own row is written');
    } finally { s.close(); }
});

test('a language this install does not offer is refused, and nothing is written', async () => {
    const s = serve();
    try {
        const res = await s.put({ locale: 'xx' });
        assert.equal(res.status, 400, JSON.stringify(res.body));
        assert.equal(res.body.code, 'locale_unavailable');
        assert.deepEqual(s.written, []);
    } finally { s.close(); }
});

test('the body names only the language: another person\'s id, or no language, is refused by name', async () => {
    const s = serve();
    try {
        const other = await s.put({ locale: 'nl', userId: 'someone-else' });
        assert.equal(other.status, 400);
        assert.equal(other.body.code, 'invalid_request');
        const none = await s.put({});
        assert.equal(none.status, 400);
        assert.ok(none.body.details.some((d) => d.path === 'body.locale'), JSON.stringify(none.body));
        assert.deepEqual(s.written, []);
    } finally { s.close(); }
});
