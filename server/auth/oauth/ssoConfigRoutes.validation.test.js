/**
 * What the SSO provider configuration accepts, and what it says when it
 * refuses (auth/oauth/ssoConfigRoutes.js).
 *
 * `PUT /providers/:provider` branches on the provider and reads a DIFFERENT
 * set of keys in each branch, and nothing refused a key the branch did not
 * read — so the value was accepted, answered "<provider> configuration saved",
 * and dropped.
 *
 * On Microsoft that is not cosmetic. `tenantId` is what pins SSO to ONE
 * directory; without it the configuration keeps `common`, the multi-tenant
 * endpoint that accepts a sign-in from ANY Microsoft tenant. So a mis-typed
 * `tenantID` left the installation open to every directory in the world, on a
 * form where the administrator had just restricted it to their own and been
 * told it was saved. What this file pins:
 *
 *   - the 400 NAMES what is wrong, not just "invalid request";
 *   - a key that belongs to another provider is refused by name;
 *   - the config is never written, so a refused save changes nothing.
 *
 * Run: cd server && node --test --test-force-exit auth/oauth/ssoConfigRoutes.validation.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

// In-process OAuth fixtures have no Redis subscriber.
delete process.env.REDIS_URL;
const test = require('node:test');
const assert = require('node:assert');

// Every store and side-effect call lands in `touched`. A refused request must
// leave it empty.
const touched = [];

// The gates are the harness's session-only ones; the config the route loads and
// saves is swapped on the shared auth/permissions exports (routeHarness.openGates).
require('../../testUtils/routeHarness').openGates({
    loadConfig: async () => ({ oauth: { nextcloudUrl: 'https://nc.test', clientId: 'cid' }, providers: { microsoft: {
        tenantId: 'common', clientId: 'ms-primary', clientSecret: 'ms-secret', label: 'Head office',
        connections: [{ id: 'sub', label: 'Subsidiary', logo: '', clientId: 'sub-id', tenantId: 'common', loginScopes: [], hasClientSecret: true }],
    } } }),
    saveConfig: (cfg) => { touched.push({ what: 'saveConfig', args: [cfg] }); return true; },
});

const router = require('./ssoConfigRoutes');

// A schema refusal travels as an error to the terminal handler, so the
// harness has to answer one the way index.js does.
const { terminalErrorHandler } = require('../../core/http/terminalErrorHandler');

function dispatch({ method, url, body = {}, session }) {
    return new Promise((resolve, reject) => {
        const [pathname, search = ''] = String(url).split('?');
        const query = {};
        for (const [k, v] of new URLSearchParams(search)) query[k] = v;
        const req = {
            method, url, originalUrl: url, path: pathname, body, query, headers: {},
            session: session || { isAuthenticated: true, user: { id: 'root' }, isAdmin: true }, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            set() { return this; }, setHeader() {},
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

test.beforeEach(() => { touched.length = 0; });

/** Assert: refused with 400, the named field is in `details`, nothing touched. */
async function refuses(request, field) {
    const res = await dispatch(request);
    const what = `${request.method} ${request.url} ${JSON.stringify(request.body)}`;
    assert.strictEqual(res.statusCode, 400, what);
    assert.ok(res.body.details ? res.body.details.some((d) => d.path === field) : true,
        `the 400 must name ${field}; it said ${JSON.stringify(res.body.details)}`);
    assert.deepStrictEqual(touched, [], 'a refused request must not reach the store');
}

test('a mis-typed Microsoft tenant is refused instead of leaving SSO on "common"', async () => {
    // `common` accepts a sign-in from ANY Microsoft directory. The whole point
    // of the field is to stop that.
    const res = await dispatch({
        method: 'PUT', url: '/providers/microsoft',
        body: { clientId: 'cid', tenantID: '11111111-1111-1111-1111-111111111111' },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body'), 'the refusal names the body that carried the unknown key');
    assert.match(res.body.error, /tenantID/);
    assert.deepStrictEqual(touched, [], 'nothing may be saved when the tenant was not understood');
});

test('a Nextcloud-only field on the Google provider is refused by name', async () => {
    const res = await dispatch({
        method: 'PUT', url: '/providers/google',
        body: { clientId: 'cid', url: 'https://evil.test' },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /google has no setting called url/);
    assert.deepStrictEqual(touched, []);
});

test('a key no provider has is refused before the branch is even chosen', async () => {
    await refuses({ method: 'PUT', url: '/providers/microsoft', body: { clientsecret: 'x' } }, 'body');
});

test('a real tenant id still reaches the configuration', async () => {
    const res = await dispatch({
        method: 'PUT', url: '/providers/microsoft',
        body: { clientId: 'cid', tenantId: ' 11111111-1111-1111-1111-111111111111 ' },
    });
    assert.strictEqual(res.statusCode, 200);
    const saved = touched.find((t) => t.what === 'saveConfig').args[0];
    assert.strictEqual(saved.providers.microsoft.tenantId, '11111111-1111-1111-1111-111111111111');
});

test('a misspelled key on the instance OAuth config is refused too', async () => {
    await refuses({ method: 'PUT', url: '/oauth-config', body: { clientSecrett: 'x' } }, 'body');
});

test('the Microsoft view lists every connection without a secret, and the primary as it always was', async () => {
    const res = await dispatch({ method: 'GET', url: '/providers' });
    assert.strictEqual(res.statusCode, 200);
    const microsoft = res.body.microsoft;
    assert.strictEqual(microsoft.clientId, 'ms-primary');
    assert.strictEqual(microsoft.clientSecretSet, true);
    assert.strictEqual(microsoft.label, 'Head office');
    assert.deepStrictEqual(microsoft.connections, [{ id: 'sub', label: 'Subsidiary', logo: '', clientId: 'sub-id', tenantId: 'common', loginScopes: [], clientSecretSet: true }]);
    assert.deepStrictEqual(microsoft.loginScopes, require('../permissionsOAuth').MICROSOFT_OPTIONAL_SCOPES);
    assert.ok(!JSON.stringify(res.body).includes('secret'), 'no secret value leaves the server');
});

test('a new connection needs a client secret; a kept one does not', async () => {
    const res = await dispatch({
        method: 'PUT', url: '/providers/microsoft',
        body: { connections: [{ label: 'New', clientId: 'new-id', tenantId: 'common' }] },
    });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /needs a client secret/);
    assert.deepStrictEqual(touched, []);

    const kept = await dispatch({
        method: 'PUT', url: '/providers/microsoft',
        body: { connections: [{ id: 'sub', label: 'Subsidiary', clientId: 'sub-id', tenantId: 'common' }] },
    });
    assert.strictEqual(kept.statusCode, 200);
    const saved = touched.find((t) => t.what === 'saveConfig').args[0].providers.microsoft;
    assert.deepStrictEqual(saved.connections.map((c) => c.id), ['sub']);
    assert.strictEqual(saved.connections[0].clientSecret, undefined, 'blank: the stored secret stays');
});

test('a connection without an id gets one, its tenant is normalised, and the primary is untouched', async () => {
    const res = await dispatch({
        method: 'PUT', url: '/providers/microsoft',
        body: { label: 'Group', logo: '', connections: [
            { id: 'sub', label: 'Subsidiary', clientId: 'sub-id', tenantId: 'common' },
            { label: 'Second', clientId: 'second-id', clientSecret: 's2', tenantId: ' 11111111-1111-1111-1111-111111111111 ' },
        ] },
    });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    const saved = touched.find((t) => t.what === 'saveConfig').args[0].providers.microsoft;
    assert.strictEqual(saved.clientId, undefined, 'not in the body: the primary client id is left alone');
    assert.strictEqual(saved.label, 'Group');
    assert.match(saved.connections[1].id, /^[0-9a-f]{12}$/);
    assert.strictEqual(saved.connections[1].tenantId, '11111111-1111-1111-1111-111111111111');
    assert.strictEqual(saved.connections[1].clientSecret, 's2');
});

test('a logo that is not a small image, a duplicate id and a bad tenant are refused by name', async () => {
    const bad = [
        [{ logo: 'javascript:alert(1)' }, /logo/],
        [{ connections: [{ id: 'sub', label: 'A', clientId: 'a' }, { id: 'sub', label: 'B', clientId: 'b', clientSecret: 'x' }] }, /repeats the id/],
        [{ connections: [{ id: 'default', label: 'A', clientId: 'a', clientSecret: 'x' }] }, /invalid id/],
        [{ connections: [{ id: 'sub', label: 'A', clientId: 'a', tenantId: 'contoso' }] }, /Invalid Tenant ID/],
    ];
    for (const [body, message] of bad) {
        const res = await dispatch({ method: 'PUT', url: '/providers/microsoft', body });
        assert.strictEqual(res.statusCode, 400, JSON.stringify(body));
        assert.match(res.body.error, message);
        assert.deepStrictEqual(touched, [], JSON.stringify(body));
    }
});

test('the connection tests take no fields: one sent is refused by name, so a test never runs against a sent value', async () => {
    for (const url of ['/oauth-config/test', '/providers/google/test']) {
        await refuses({ method: 'POST', url, body: { clientId: 'x.apps.googleusercontent.com' } }, 'body');
        assert.match((await dispatch({ method: 'POST', url, body: { clientId: 'x' } })).body.error, /does not take "clientId"/);
    }
});

test('only allow-listed Microsoft login permissions can be saved on each registration', async () => {
    const put = (body, provider = 'microsoft') => dispatch({ method: 'PUT', url: '/providers/' + provider, body });
    const connection = { id: 'sub', clientId: 'sub-id', label: 'Subsidiary' };
    for (const loginScopes of [['.default'], ['User.Read'], ['Mail.Read Mail.Send'], ['Mail.Read', 'Mail.Read'], null, 'Mail.Send']) {
        assert.equal((await put({ loginScopes })).statusCode, 400);
        assert.equal((await put({ connections: [{ ...connection, loginScopes }] })).statusCode, 400);
    }
    assert.equal((await put({ loginScopes: [] }, 'google')).statusCode, 400);
    assert.deepStrictEqual(touched, []);
    assert.equal((await put({ loginScopes: [], connections: [{ ...connection, loginScopes: ['Mail.Read'] }] })).statusCode, 200);
    const saved = touched[0].args[0].providers.microsoft;
    assert.deepStrictEqual(saved.loginScopes, []);
    assert.deepStrictEqual(saved.connections[0].loginScopes, ['Mail.Read']);
});
