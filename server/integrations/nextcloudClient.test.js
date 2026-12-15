/**
 * nextcloudClient — the session-shape → Nextcloud-access contract.
 *
 * THE regression this file exists to prevent: an org admin of a Nextcloud-
 * connected org logs in at beeflow.nl in a normal browser (or through the
 * x-session-token bridge) and can suddenly not reach their Nextcloud files,
 * because the resolution chain only recognised sessions minted by the
 * connector JWT middleware. The binding is an ORG-LEVEL fact (see
 * auth/ncAudience.js) and must be derivable from the DB row alone.
 *
 * Every real session writer's shape is exercised table-driven below. If you
 * add a new way of establishing a session, add its shape here AND to
 * auth/sessionShapes.contract.test.js — that is the mechanism that keeps this
 * bug class extinct.
 *
 * Also carries the HMAC v2 contract vector shared with the connector repo
 * (nextcloud-connector/test/ncProxy.test.js verifies the same vector with the
 * real verifyHmac): ts\nMETHOD\npath\nncUid\nsha256(body).
 *
 * Fake stores injected into require.cache — no Postgres, no network.
 *
 * Run: node --test server/integrations/nextcloudClient.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');

// Connector calls go through nextcloudFetch (the Nextcloud host gate). With
// the private-hosts switch on it uses the global fetch, which is what the
// connector-mode tests below stub; without it the guarded undici client would
// resolve the fake hosts for real.
process.env.NEXTCLOUD_ALLOW_PRIVATE_HOSTS = '1';

// ── require.cache fakes (must precede requiring the module under test) ──────

const state = {
    users: new Map(),
    orgs: new Map(),
    appPasswords: new Map(),
    secrets: new Map(),
    updates: [],
};

const userStoreMock = {
    getUser: async (id) => state.users.get(id) || null,
    getOrganization: async (id) => state.orgs.get(id) || null,
    getAppPassword: async (id) => state.appPasswords.get(id) || null,
    updateUser: async (id, updates) => { state.updates.push({ id, updates }); },
};
const configStoreMock = {
    getSecret: async (key) => state.secrets.get(key) || null,
    getConfig: async () => ({ nextcloudUrl: 'https://cloud.example.com' }),
};
const permissionsMock = {
    loadConfig: async () => ({}),
    resolveUserOrgIds: async () => null,
};

function inject(rel, exports) {
    const resolved = require.resolve(path.join(__dirname, rel));
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
inject('../stores/userStore.js', userStoreMock);
inject('../stores/configStore.js', configStoreMock);
inject('../auth/permissions.js', permissionsMock);
// auth/ncAudience is NOT mocked: the real org-level gate runs against the
// fake userStore, so a change to its NC-org definition is felt here.

const ncClient = require('./nextcloudClient');

const ORG = 'org-nc-1';
const USER = 'user-1';
const NC_UID = 'tom';
const TENANT_KEY = 'a'.repeat(64);

function seedNcOrg(overrides = {}) {
    state.orgs.set(ORG, {
        id: ORG,
        nc_instance_id: 'nc-host:cloud.example.com',
        connector_callback_url: 'https://cloud.example.com/index.php/apps/app_api/proxy/bee_flow',
        ...overrides,
    });
    state.secrets.set(`connector_tenant_key_${ORG}`, TENANT_KEY);
}

function seedBoundUser(row = {}) {
    state.users.set(USER, {
        id: USER,
        email: 'tom@example.com',
        organizationId: ORG,
        nc_uid: NC_UID, // raw column spelling — snake_case, as SELECT * returns it
        ...row,
    });
}

beforeEach(() => {
    state.users.clear();
    state.orgs.clear();
    state.appPasswords.clear();
    state.secrets.clear();
    state.updates.length = 0;
});

// ── The four real session shapes, copied from their writers ─────────────────

// auth/connectorJwt.js:547-607 — the connector-JWT (embedded) session.
const connectorJwtSession = () => ({
    isAuthenticated: true,
    user: {
        id: USER, email: 'tom@example.com', displayName: 'Tom', role: 'user',
        orgRole: 'org_admin', organizationId: ORG, ncUid: NC_UID,
        provider: 'nextcloud_connector',
    },
    connectorOrgId: ORG,
    connectorNcUid: NC_UID,
});

// auth/loginRoutes.js:406-412,478 — the standalone cookie login. No provider,
// no organizationId, no nc_uid: exactly the shape that used to lose NC access.
const standaloneSession = () => ({
    isAuthenticated: true,
    user: { id: USER, displayName: 'Tom', role: 'user', avatar: null, avatarType: null },
    isAdmin: false,
});

// auth/opaqueRoutes.js:337-343 — OPAQUE login; same minimal user shape.
const opaqueSession = () => ({
    isAuthenticated: true,
    user: { id: USER, displayName: 'Tom', role: 'user' },
});

// index.js /api/session-token — the popup→iframe bridge payload after
// Object.assign(req.session, data). Includes the connector extras since the
// bridge started forwarding them.
const bridgedSession = () => ({
    user: { id: USER, displayName: 'Tom', role: 'user' },
    oauthProvider: undefined,
    isAuthenticated: true,
    isAdmin: false,
    connectorOrgId: ORG,
    connectorNcUid: NC_UID,
});

const SHAPES = [
    ['connector-JWT session', connectorJwtSession],
    ['standalone login session', standaloneSession],
    ['opaque login session', opaqueSession],
    ['bridged session', bridgedSession],
];

for (const [name, build] of SHAPES) {
    test(`resolveNcBinding: ${name} of an NC-bound user resolves {orgId, ncUid}`, async () => {
        seedNcOrg();
        seedBoundUser();
        const binding = await ncClient.resolveNcBinding(build(), USER);
        assert.deepEqual(binding, { orgId: ORG, ncUid: NC_UID });
    });

    test(`resolveAuth: ${name} of an NC-bound user yields connector mode`, async () => {
        seedNcOrg();
        seedBoundUser();
        const auth = await ncClient.resolveAuth(build(), USER);
        assert.equal(auth.mode, 'connector');
        assert.equal(auth.uid, NC_UID);
        assert.ok(auth.baseUrl.endsWith('/nc'), `baseUrl should target /nc/*, got ${auth.baseUrl}`);
    });

    test(`isConnected: ${name} of an NC-bound user reports connected`, async () => {
        seedNcOrg();
        seedBoundUser();
        assert.equal(await ncClient.isConnected(build(), USER), true);
    });
}

// ── The snake_case contract (the twice-fixed, once-surviving bug class) ─────

test('resolveNcBinding: a row carrying ONLY nc_uid (raw column) resolves', async () => {
    seedNcOrg();
    state.users.set(USER, { id: USER, organizationId: ORG, nc_uid: NC_UID });
    const binding = await ncClient.resolveNcBinding(standaloneSession(), USER);
    assert.deepEqual(binding, { orgId: ORG, ncUid: NC_UID });
});

test('resolveNcBinding: a row carrying ONLY the camelCase alias also resolves', async () => {
    seedNcOrg();
    state.users.set(USER, { id: USER, organizationId: ORG, ncUid: NC_UID });
    const binding = await ncClient.resolveNcBinding(standaloneSession(), USER);
    assert.deepEqual(binding, { orgId: ORG, ncUid: NC_UID });
});

test('resolveNcBinding: session user nc_uid (raw spelling) is honoured without a DB read', async () => {
    seedNcOrg();
    // No user row at all: if the session carries org + raw-spelled uid, the
    // fast path must not require the row.
    const session = {
        user: { id: USER, organizationId: ORG, nc_uid: NC_UID },
    };
    const binding = await ncClient.resolveNcBinding(session, USER);
    assert.deepEqual(binding, { orgId: ORG, ncUid: NC_UID });
});

// ── Negatives: the gate must not widen access ───────────────────────────────

test('resolveNcBinding: non-NC org is refused even with an nc_uid on the row', async () => {
    state.orgs.set(ORG, { id: ORG }); // no nc_instance_id, no registration_source
    state.secrets.set(`connector_tenant_key_${ORG}`, TENANT_KEY);
    seedBoundUser();
    assert.equal(await ncClient.resolveNcBinding(standaloneSession(), USER), null);
});

test('resolveNcBinding: registration_source=nextcloud_connector qualifies without nc_instance_id', async () => {
    state.orgs.set(ORG, { id: ORG, registration_source: 'nextcloud_connector', connector_callback_url: 'https://nc.example.com/x' });
    state.secrets.set(`connector_tenant_key_${ORG}`, TENANT_KEY);
    seedBoundUser();
    const binding = await ncClient.resolveNcBinding(standaloneSession(), USER);
    assert.deepEqual(binding, { orgId: ORG, ncUid: NC_UID });
});

test('resolveNcBinding: NC org but a row without any nc uid → null', async () => {
    seedNcOrg();
    state.users.set(USER, { id: USER, organizationId: ORG });
    assert.equal(await ncClient.resolveNcBinding(standaloneSession(), USER), null);
});

test('resolveNcBinding: unknown user and bare session → null', async () => {
    seedNcOrg();
    assert.equal(await ncClient.resolveNcBinding(standaloneSession(), USER), null);
    assert.equal(await ncClient.resolveNcBinding(null, null), null);
});

test('resolveAuth: NC org missing connector_callback_url falls through to the credential error', async () => {
    seedNcOrg({ connector_callback_url: null });
    seedBoundUser();
    await assert.rejects(
        () => ncClient.resolveAuth(standaloneSession(), USER),
        /Nextcloud not connected/,
    );
});

test('resolveAuth: missing tenant key falls through to the credential error', async () => {
    seedNcOrg();
    state.secrets.clear();
    seedBoundUser();
    await assert.rejects(
        () => ncClient.resolveAuth(standaloneSession(), USER),
        /Nextcloud not connected/,
    );
});

test('resolveAuth: non-NC user with no credentials still gets the actionable error', async () => {
    state.users.set(USER, { id: USER, organizationId: 'org-plain' });
    state.orgs.set('org-plain', { id: 'org-plain' });
    await assert.rejects(
        () => ncClient.resolveAuth(standaloneSession(), USER),
        /Settings → Connections/,
    );
});

test('resolveAuth: a saved app password still wins over the DB-backed connector fallback', async () => {
    // Priority contract: existing working paths must be untouched — the
    // connector fallback only runs where the call previously threw.
    seedNcOrg();
    seedBoundUser();
    state.appPasswords.set(USER, { username: 'tom', password: 'app-pass', url: 'https://cloud.example.com' });
    const auth = await withFetch(async () => new Response('', { status: 503 }),
        () => ncClient.resolveAuth(standaloneSession(), USER));
    assert.equal(auth.mode, 'basic');
    assert.equal(auth.username, 'tom');
});

// ── App password: the login name is not the WebDAV uid ──────────────────────

/** Run `body` with the global fetch replaced by `impl`. */
async function withFetch(impl, body) {
    const realFetch = globalThis.fetch;
    globalThis.fetch = impl;
    try { return await body(); } finally { globalThis.fetch = realFetch; }
}

test('app password: the WebDAV uid comes from Nextcloud, the login name stays for Basic auth', async () => {
    // Login Flow v2 hands back the name the person signed in with — an e-mail
    // address, or an LDAP login — while /remote.php/dav/files/<uid>/ wants the uid.
    state.appPasswords.set(USER, { username: 'jan@example.org', password: 'app-pass', url: 'https://cloud-a.example.com' });
    const seen = [];
    const auth = await withFetch(async (url, init) => {
        seen.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') });
        return new Response(JSON.stringify({ ocs: { data: { id: 'jan' } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }, async () => {
        const first = await ncClient.resolveAuth(standaloneSession(), USER);
        await ncClient.resolveAuth(standaloneSession(), USER);
        const basicOnly = await ncClient.resolveBasicAuthOrNull(USER);
        assert.equal(basicOnly.uid, 'jan');
        return first;
    });
    assert.equal(auth.mode, 'basic');
    assert.equal(auth.uid, 'jan');
    assert.equal(auth.username, 'jan@example.org', 'Basic auth keeps the name the app password was made for');
    assert.equal(ncClient.webdavRoot(auth.baseUrl, auth.uid), 'https://cloud-a.example.com/remote.php/dav/files/jan');
    assert.deepEqual(seen.map((c) => c.url), ['https://cloud-a.example.com/ocs/v2.php/cloud/user?format=json'], 'asked once, then remembered');
    assert.equal(seen[0].authorization, 'Basic ' + Buffer.from('jan@example.org:app-pass').toString('base64'));
});

test('app password: when Nextcloud cannot be asked, the login name is used as before', async () => {
    state.appPasswords.set(USER, { username: 'piet', password: 'app-pass', url: 'https://cloud-b.example.com' });
    for (const impl of [async () => new Response('', { status: 401 }), async () => { throw new Error('ECONNREFUSED'); }, async () => new Response('<html>', { status: 200 })]) {
        const auth = await withFetch(impl, () => ncClient.resolveAuth(standaloneSession(), USER));
        assert.equal(auth.uid, 'piet');
    }
});

// ── HMAC v2 contract vector (shared with nextcloud-connector/test) ──────────

test('connector fetch signs the HMAC v2 vector: ts\\nMETHOD\\npath\\nncUid\\nsha256(body)', async () => {
    seedNcOrg();
    seedBoundUser();
    const auth = await ncClient.resolveAuth(connectorJwtSession(), USER);
    assert.equal(auth.mode, 'connector');

    const captured = [];
    const realFetch = global.fetch;
    const realNow = Date.now;
    const FIXED_TS = 1755772800000; // 2026-08-21T10:40:00Z, arbitrary but pinned
    global.fetch = async (url, options) => {
        captured.push({ url, options });
        return { status: 200, ok: true, headers: { get: () => null } };
    };
    Date.now = () => FIXED_TS;
    try {
        await auth.fetch(`${auth.baseUrl}/remote.php/dav/files/${NC_UID}/`, { method: 'PROPFIND' });
    } finally {
        global.fetch = realFetch;
        Date.now = realNow;
    }

    assert.equal(captured.length, 1);
    const { options } = captured[0];
    // WebDAV verbs tunnel as POST + X-HTTP-Method-Override, signed over the REAL method.
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['X-HTTP-Method-Override'], 'PROPFIND');
    assert.equal(options.headers['X-Beeflow-NC-Uid'], NC_UID);

    const [ts, sig] = String(options.headers['X-Beeflow-Sig']).split('.');
    assert.equal(Number(ts), Math.floor(FIXED_TS / 1000));
    const emptyBodyHash = crypto.createHash('sha256').update('').digest('hex');
    const message = `${ts}\nPROPFIND\n/nc/remote.php/dav/files/${NC_UID}/\n${NC_UID}\n${emptyBodyHash}`;
    const expected = crypto.createHmac('sha256', TENANT_KEY).update(message).digest('hex');
    assert.equal(sig, expected,
        'HMAC v2 signature drifted — if this change is intentional, update the matching vector in nextcloud-connector/test/ncProxy.test.js IN THE SAME CHANGE');
});

test('connector fetch sends the %-escaped wire URL but signs the original decoded path', async () => {
    seedNcOrg();
    seedBoundUser();
    const auth = await ncClient.resolveAuth(connectorJwtSession(), USER);
    const captured = [];
    const realFetch = global.fetch;
    global.fetch = async (url, options) => {
        captured.push({ url, options });
        return { status: 200, ok: true, headers: { get: () => null } };
    };
    try {
        await auth.fetch(`${auth.baseUrl}/remote.php/dav/files/${NC_UID}/q%3Fmark.txt`, { method: 'PUT', body: 'x' });
    } finally {
        global.fetch = realFetch;
    }
    const { url, options } = captured[0];
    assert.ok(url.endsWith(`/remote.php/dav/files/${NC_UID}/q%253Fmark.txt`), url);
    const [ts, sig] = String(options.headers['X-Beeflow-Sig']).split('.');
    const bodyHash = crypto.createHash('sha256').update('x').digest('hex');
    const message = `${ts}\nPUT\n/nc/remote.php/dav/files/${NC_UID}/q%3Fmark.txt\n${NC_UID}\n${bodyHash}\nc1`;
    assert.equal(sig, crypto.createHmac('sha256', TENANT_KEY).update(message).digest('hex'));
});

// ── downloadBinary: the size cap holds before and during the download ───────

const fsDl = require('fs');
const osDl = require('os');

/** A WebDAV GET answer of `total` bytes in 64 KiB chunks; `pulled` counts what was read. */
function bigBody(total, { declare = true } = {}) {
    const meter = { pulled: 0 };
    const chunk = new Uint8Array(64 * 1024);
    const stream = new ReadableStream({
        pull(controller) {
            if (meter.pulled >= total) { controller.close(); return; }
            const n = Math.min(chunk.length, total - meter.pulled);
            meter.pulled += n;
            controller.enqueue(chunk.subarray(0, n));
        },
    });
    const headers = { 'content-type': 'video/mp4' };
    if (declare) headers['content-length'] = String(total);
    return { meter, response: new Response(stream, { status: 200, headers }) };
}

async function download(answer, opts) {
    seedBoundUser({ organizationId: null });
    state.appPasswords.set(USER, { username: 'tom', password: 'app-pass', url: 'https://cloud.example.com' });
    const dest = path.join(osDl.tmpdir(), `nc-dl-${process.pid}-${crypto.randomUUID()}.mp4`);
    const realFetch = global.fetch;
    global.fetch = async () => answer;
    try {
        const out = await ncClient.downloadBinary(standaloneSession(), USER, '/Talk/Recording/abc/rec.mp4', dest, opts)
            .then((r) => ({ result: r }), (err) => ({ err }));
        return { ...out, exists: fsDl.existsSync(dest), dest };
    } finally {
        global.fetch = realFetch;
    }
}

const MB = 1024 * 1024;

test('downloadBinary: a declared size over the cap is refused before anything is written', async () => {
    const { meter, response } = bigBody(8 * MB);
    const { err, exists } = await download(response, { maxBytes: 2 * MB });
    assert.equal(err?.code, ncClient.DOWNLOAD_TOO_LARGE);
    assert.equal(exists, false, 'no scratch file');
    assert.ok(meter.pulled <= 2 * 64 * 1024, `body not read (pulled ${meter.pulled})`);
});

test('downloadBinary: an undeclared body is cut off at the cap and the partial file removed', async () => {
    const { meter, response } = bigBody(8 * MB, { declare: false });
    const { err, exists } = await download(response, { maxBytes: 2 * MB });
    assert.equal(err?.code, ncClient.DOWNLOAD_TOO_LARGE);
    assert.equal(exists, false, 'partial file removed');
    assert.ok(meter.pulled < 4 * MB, `stopped reading near the cap (pulled ${meter.pulled})`);
});

test('downloadBinary: a file under the cap, or with no cap, downloads whole', async () => {
    for (const opts of [{ maxBytes: 2 * MB }, undefined]) {
        const { response } = bigBody(MB + 7);
        const { result, err, exists, dest } = await download(response, opts);
        assert.equal(err, undefined);
        assert.equal(result.size, MB + 7);
        assert.equal(result.contentType, 'video/mp4');
        assert.ok(exists);
        fsDl.rmSync(dest, { force: true });
    }
});

// ── Maintenance mode and an answer from a proxy ─────────────────────────────

test('a 503 with the maintenance header is answered at once: one request, and the error says maintenance', async () => {
    seedBoundUser({ organizationId: null });
    state.appPasswords.set(USER, { username: 'tom', password: 'app-pass', url: 'https://cloud.example.com' });
    let calls = 0;
    const started = Date.now();
    const err = await withFetch(async () => {
        calls += 1;
        return new Response('', { status: 503, headers: { 'X-Nextcloud-Maintenance-Mode': '1', 'Retry-After': '120' } });
    }, () => ncClient.downloadBinary(standaloneSession(), USER, '/a/rec.mp4', path.join(osDl.tmpdir(), `nc-dl-${process.pid}-maint.mp4`))
        .then(() => null, (e) => e));
    assert.equal(calls, 1, 'no retry');
    assert.ok(Date.now() - started < 400, 'no backoff sleep');
    assert.match(err.message, /maintenance mode \(503\)/);
});

test('downloadBinary: a status only a proxy sends is worded as the proxy, any other failure keeps its status line', async () => {
    const proxied = await download(new Response('<html>error</html>', { status: 522, headers: { 'content-type': 'text/html' } }));
    assert.match(proxied.err.message, /proxy in front of Nextcloud answered instead of Nextcloud \(522\)/);
    const plain = await download(new Response('', { status: 500 }));
    assert.equal(plain.err.message, 'Nextcloud download failed (500)');
});

test('simultaneous app-password lookups share one request per credential and respect a replacement', async () => {
    const user = 'u-fanout';
    const account = { username: 'login@example.org', password: 'first', url: 'https://cloud-a.example.com' };
    state.appPasswords.set(user, account);
    let calls = 0;
    await withFetch(async () => {
        const number = ++calls;
        await new Promise(resolve => setImmediate(resolve));
        return Response.json({ ocs: { data: { id: 'uid-' + number } } });
    }, async () => {
        const burst = await Promise.all(Array.from({ length: 50 }, () => ncClient.resolveAuth(standaloneSession(), user)));
        assert.equal(calls, 1);
        assert.ok(burst.every(result => result.uid === 'uid-1'));
        state.appPasswords.set(user, { ...account, password: 'replacement' });
        assert.equal((await ncClient.resolveAuth(standaloneSession(), user)).uid, 'uid-2');
        assert.equal(calls, 2);
    });
});

test('an unattended OAuth lookup shares only the current binding, and a failed request can be retried', async () => {
    const user = 'u-oauth';
    const resolve = accessToken => ncClient.resolveAuth({
        user: { id: user }, automationProviders: { nextcloud: { accessToken } },
    }, user);
    let calls = 0;
    await withFetch(async () => {
        const number = ++calls;
        await new Promise(resolve => setImmediate(resolve));
        if (number === 1) return new Response('', { status: 503 });
        return Response.json({ ocs: { data: { id: 'uid-' + number } } });
    }, async () => {
        await assert.rejects(resolve('original'), /503/);
        const burst = await Promise.all(Array.from({ length: 50 }, () => resolve('original')));
        assert.equal(calls, 2);
        assert.ok(burst.every(result => result.uid === 'uid-2'));
        assert.equal((await resolve('changed')).uid, 'uid-3');
        assert.equal(calls, 3);
    });
});
