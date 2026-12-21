/**
 * What GET /builder/session/:appId accepts (routes/ai/appStudioBuilder/
 * sessionSnapshot.js): nothing from the query. There is one snapshot per app
 * and it comes back whole, so a `?version=` that looks like it asks for an
 * older one is refused by name rather than answered with the latest.
 *
 * Run: cd server && node --test routes/ai/appStudioBuilder/sessionSnapshot.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every read lands in `touched`. A refused request must leave it empty.
const touched = [];
const pass = (req, res, next) => next();

const MOCKS = {
    '../../../stores/studioAppStore': {
        // app1 has a session, fresh has none yet, theirs belongs to someone else.
        getStudioApp: async (appId) => ({ app1: { id: 'app1', userId: 'u1' }, fresh: { id: 'fresh', userId: 'u1' }, built: { id: 'built', userId: 'u2' }, theirs: { id: 'theirs', userId: 'u2' } })[appId] ?? null,
        getBuilderSession: async (appId, userId) => {
            touched.push({ appId, userId });
            return appId === 'app1' ? { sessionId: 's1', messages: [] } : null;
        },
        // A builder's own conversation, per app and builder.
        getBuilderSessionOf: async (appId, userId) => {
            touched.push({ appId, userId, of: 'builder' });
            return { sessionId: `own-${userId}`, messages: [] };
        },
    },
    '../../../auth/permissions': { requireAuth: pass },
    // u1 owns app1 and fresh and builds built (owned by u2); theirs is u2's alone.
    '../../studioApps/access': {
        buildRoleOf: async (app, userId) => {
            if (!app) return null;
            if (app.userId === userId) return 'owner';
            return app.id === 'built' && userId === 'u1' ? 'builder' : null;
        },
    },
};

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:app-builder-snapshot-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /appStudioBuilder[\\/]sessionSnapshot\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./sessionSnapshot');
test.after(() => { Module._resolveFilename = originalResolve; });

// A schema refusal travels as an error to the terminal handler, so the
// harness has to answer one the way index.js does.
const { terminalErrorHandler } = require('../../../core/http/terminalErrorHandler');

function dispatch({ method, url }) {
    return new Promise((resolve, reject) => {
        const [pathname, search = ''] = url.split('?');
        const query = Object.fromEntries(new URLSearchParams(search));
        const req = {
            method, url, originalUrl: url, path: pathname, body: undefined, query, headers: {},
            session: { isAuthenticated: true, user: { id: 'u1' } }, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error(`fell through: ${method} ${url}`));
            terminalErrorHandler(err, req, res, (e) => reject(e));
        });
    });
}

const initialTeamSetting = process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
test.beforeEach(() => {
    touched.length = 0;
    delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
});
test.afterEach(() => {
    if (initialTeamSetting === undefined) delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
    else process.env.STUDIO_APP_TEAM_BUILD_ENABLED = initialTeamSetting;
});

test('a version the route cannot serve is refused by name, not answered with the latest', async () => {
    const res = await dispatch({ method: 'GET', url: '/session/app1?version=3' });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.code, 'invalid_request');
    assert.match(res.body.error, /version/);
    assert.deepStrictEqual(touched, []);
});

test('the plain request the builder sends on mount still rehydrates, scoped to the caller', async () => {
    const res = await dispatch({ method: 'GET', url: '/session/app1' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, { team: { enabled: true }, snapshot: { sessionId: 's1', messages: [] } });
    assert.deepStrictEqual(touched, [{ appId: 'app1', userId: 'u1' }]);
});

test('an own app without a builder session yet answers an empty session, not a 404', async () => {
    const res = await dispatch({ method: 'GET', url: '/session/fresh' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, { team: { enabled: true }, snapshot: null });
});

test('a builder of the app gets their own conversation, never the owner\'s', async () => {
    const res = await dispatch({ method: 'GET', url: '/session/built' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, { team: { enabled: true }, snapshot: { sessionId: 'own-u1', messages: [] } });
    assert.deepStrictEqual(touched, [{ appId: 'built', userId: 'u1', of: 'builder' }]);
});

test('an app of someone else, or one that does not exist, still answers 404 without reading a session', async () => {
    for (const appId of ['theirs', 'gone']) {
        const res = await dispatch({ method: 'GET', url: `/session/${appId}` });
        assert.strictEqual(res.statusCode, 404, appId);
    }
    assert.deepStrictEqual(touched, []);
});

test('a disabled team leaves the individual conversation available without advertising team runs', async () => {
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '0';
    const res = await dispatch({ method: 'GET', url: '/session/built' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, { snapshot: { sessionId: 'own-u1', messages: [] } });
    assert.deepStrictEqual(touched, [{ appId: 'built', userId: 'u1', of: 'builder' }]);
});
