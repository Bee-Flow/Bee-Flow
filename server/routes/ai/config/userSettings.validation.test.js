/**
 * What POST /ai/user-settings accepts, and what it says when it refuses
 * (routes/ai/config/userSettings.js).
 *
 * The handler read each key by hand and wrote as it went, so a refusal
 * half-way left the fields before it already saved; `memoryEnabled: "false"`
 * was stored as true; `enabledApps` was stored as whatever arrived; and the
 * SignRequest subdomain was pasted into a URL unchecked. What this pins:
 *
 *   - nothing is written when anything in the body is refused;
 *   - a boolean is a boolean — the text "false" is a 400, not a "yes";
 *   - the 400 names the field and says what it takes.
 *
 * Run: cd server && node --test routes/ai/config/userSettings.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every config write lands in `touched`. A refused request must leave it empty.
const touched = [];
const clearedNmbrsCache = [];
const secretStore = {};
const pass = (req, res, next) => next();

const MOCKS = {
    '../../../stores/configStore': {
        getConfig: async () => null,
        getSecret: async (key) => secretStore[key] ?? null,
        setSecret: async (key, value) => { touched.push({ what: 'setSecret', key, value }); },
        setConfig: async (key, value) => { touched.push({ what: 'setConfig', key, value }); },
    },
    // The shapes below are the real modules' own (afasTools, nmbrsTools,
    // vplanTools); mocked so the test does not load the integrations.
    '../../../integrations/afasTools': {
        normalizeAfasToken: (raw) => (/^[0-9A-Fa-f]{16,128}$/.test(String(raw || '').trim()) ? `<token>${raw}</token>` : null),
    },
    '../../../integrations/nmbrsTools': {
        SUBDOMAIN_RE: /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i,
        TOKEN_RE: /^[\x21-\x7E]{16,512}$/,
        EMAIL_RE: /^[^\s@,;]{1,128}@[^\s@,;]{1,128}$/,
        clearNmbrsPageCacheForUser: (userId) => { clearedNmbrsCache.push(userId); },
    },
    '../../../integrations/vplanTools': {
        API_KEY_RE: /^[A-Za-z0-9._~-]{16,512}$/,
        API_ENV_RE: /^[A-Za-z0-9._~-]{4,128}$/,
    },
    '../../../integrations/firebirdTools': {
        HOST_RE: /^[A-Za-z0-9.-]{1,253}$|^\[[0-9A-Fa-f:]{2,45}\]$/,
        PORT_RE: /^([1-9]\d{0,4})$/,
        DATABASE_RE: /^[^\r\n\0]{1,512}$/,
        USER_RE: /^[^\r\n\0:@/\\\s]{1,63}$/,
        PASSWORD_RE: /^[^\r\n\0]{1,255}$/,
        CHARSET_RE: /^[A-Za-z0-9_]{1,31}$/,
    },
    '../../../learning/progressValidation': {
        sanitizeLearningProgress: (input) => (JSON.stringify(input).length > 1000
            ? { map: null, dropped: [], error: 'too_large' }
            : { map: input, dropped: [], error: null }),
        mergeLearningProgress: (a, b) => ({ ...a, ...b }),
    },
    '../../../stores/memoryQueries': {
        deleteSensitiveForUser: async (userId) => { touched.push({ what: 'deleteSensitive', key: userId }); return 0; },
    },
    '../../../learning/certificates': { readServerProgress: async () => ({}) },
    '../../../auth/permissions': { requireAuth: pass },
    '../../../auth/orgScope': { orgScope: async () => ({ orgId: null, homeOrgId: null }) },
    '../../../core/memory/memoryPolicy': {
        memoryEnabledKey: (userId) => `memory_enabled_user_${userId}`,
        memorySensitiveOptInKey: (userId) => `memory_sensitive_opt_in_user_${userId}`,
        isMemoryEnabledForUser: async () => true,
        getOrgMemorySettings: async () => ({ enabled: true, sensitiveOptInAllowed: orgAllowsSensitive, maxPerUser: 1000 }),
        ORG_DEFAULTS: { enabled: true, sensitiveOptInAllowed: false, maxPerUser: 1000 },
    },
};

let orgAllowsSensitive = false;
const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:user-settings-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /config[\\/](userSettings|firebirdFields)\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./userSettings');
test.after(() => { Module._resolveFilename = originalResolve; });

// A schema refusal travels as an error to the terminal handler, so the
// harness has to answer one the way index.js does.
const { terminalErrorHandler } = require('../../../core/http/terminalErrorHandler');

function post(body) {
    const url = '/user-settings';
    return new Promise((resolve, reject) => {
        const req = {
            method: 'POST', url, originalUrl: url, path: url, body, query: {}, headers: {},
            session: { user: { id: 'u1' } }, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error('fell through: POST /user-settings'));
            terminalErrorHandler(err, req, res, (e) => reject(e));
        });
    });
}

const written = (key) => touched.find((t) => t.key === key);

test.beforeEach(() => { for (const k of Object.keys(secretStore)) delete secretStore[k]; touched.length = 0; orgAllowsSensitive = false; });

test('memory switched off as the text "false" is refused, not stored as ON', async () => {
    const res = await post({ memoryEnabled: 'false' });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body.memoryEnabled'));
    assert.deepStrictEqual(touched, []);
});

test('memory switched off as a boolean is stored as off', async () => {
    const res = await post({ memoryEnabled: false });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('memory_enabled_user_u1').value, false);
});

test('the Cowork view is stored per person; a view outside the list is refused', async () => {
    const res = await post({ coworkView: 'chat' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('cowork_view_user_u1').value, 'chat');
    touched.length = 0;
    const refused = await post({ coworkView: 'grid' });
    assert.strictEqual(refused.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('personal orb size is independent of the view and can return to the organisation default', async () => {
    for (const coworkOrb of ['auto', 'large', 'compact', 'off', 'inherit']) {
        touched.length = 0;
        const res = await post({ coworkOrb });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(written('cowork_orb_user_u1').value, coworkOrb);
        assert.strictEqual(written('cowork_view_user_u1'), undefined);
    }
    touched.length = 0;
    assert.strictEqual((await post({ coworkView: 'advanced', coworkOrb: 'bad' })).statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('the last chat opened is stored per person; another kind of chat is refused', async () => {
    const res = await post({ lastUsedChat: { mode: 'agent', agentId: 'ag-1' } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(written('last_used_chat_user_u1').value, { mode: 'agent', agentId: 'ag-1' });
    touched.length = 0;
    const direct = await post({ lastUsedChat: { mode: 'direct-chat' } });
    assert.strictEqual(direct.statusCode, 200);
    assert.deepStrictEqual(written('last_used_chat_user_u1').value, { mode: 'direct-chat', agentId: null });
    touched.length = 0;
    const refused = await post({ lastUsedChat: { mode: 'project', agentId: 'x' } });
    assert.strictEqual(refused.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('the places kept in the menu are stored per person, each once; another place is refused', async () => {
    const res = await post({ menuPins: ['meetings', 'learning', 'meetings'] });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(written('menu_pins_user_u1').value, ['meetings', 'learning']);
    touched.length = 0;
    const none = await post({ menuPins: [] });
    assert.strictEqual(none.statusCode, 200);
    assert.deepStrictEqual(written('menu_pins_user_u1').value, []);
    touched.length = 0;
    const refused = await post({ menuPins: ['admin'] });
    assert.strictEqual(refused.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test("a person's own menu is stored per person: every item once, a category with its items; an unknown place or kind is refused", async () => {
    const project = { kind: 'project', id: 'p1', label: 'Launch' };
    const res = await post({ menuLayout: {
        top: [{ kind: 'place', id: 'tasks' }, project],
        pinned: [project, { kind: 'app', id: 'a1', label: 'Hours' }],
        groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'place', id: 'tasks' }, { kind: 'form', id: 'f1' }] }],
    } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(written('menu_layout_user_u1').value, {
        top: [{ kind: 'place', id: 'tasks' }, project],
        pinned: [{ kind: 'app', id: 'a1', label: 'Hours' }],
        groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'form', id: 'f1' }] }],
    });
    for (const bad of [
        { top: [{ kind: 'place', id: 'admin' }], pinned: [], groups: [] },
        { top: [{ kind: 'chat', id: 'c1' }], pinned: [], groups: [] },
        { top: [], pinned: [], groups: [{ id: 'g1', label: '', items: [] }] },
    ]) {
        touched.length = 0;
        const refused = await post({ menuLayout: bad });
        assert.strictEqual(refused.statusCode, 400);
        assert.deepStrictEqual(touched, []);
    }
});

test("a person's own menu holds submenus one level deep, and sections of Studio and admin pages", async () => {
    const hours = { kind: 'app', id: 'a1', label: 'Hours' };
    const clients = { kind: 'menu', id: 'm1', label: 'Clients', items: [hours, { kind: 'studio', id: 'agents', label: 'Agents' }, hours] };
    const res = await post({ menuLayout: {
        top: [clients, { kind: 'admin', id: 'people', label: 'People' }],
        pinned: [hours],
        groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'menu', id: 'm2', label: 'Later', items: [] }] }],
    } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(written('menu_layout_user_u1').value, {
        top: [{ ...clients, items: [hours, { kind: 'studio', id: 'agents', label: 'Agents' }] }, { kind: 'admin', id: 'people', label: 'People' }],
        pinned: [],
        groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'menu', id: 'm2', label: 'Later', items: [] }] }],
    });
    for (const bad of [
        // A submenu in a submenu, a submenu without a name, an item that holds items.
        { top: [{ kind: 'menu', id: 'm1', label: 'Clients', items: [{ kind: 'menu', id: 'm2', label: 'Deeper', items: [] }] }], pinned: [], groups: [] },
        { top: [{ kind: 'menu', id: 'm1', label: ' ', items: [] }], pinned: [], groups: [] },
        { top: [{ kind: 'app', id: 'a1', items: [] }], pinned: [], groups: [] },
    ]) {
        touched.length = 0;
        const refused = await post({ menuLayout: bad });
        assert.strictEqual(refused.statusCode, 400);
        assert.deepStrictEqual(touched, []);
    }
});

test('sensitive opt-in is refused with 403 when the organisation does not allow it', async () => {
    const res = await post({ memorySensitiveOptIn: true });
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.code, 'sensitive_not_allowed');
    assert.deepStrictEqual(touched, []);
});

test('sensitive opt-in as the text "true" is refused', async () => {
    const res = await post({ memorySensitiveOptIn: 'true' });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('sensitive opt-in on is stored when the organisation allows it, and deletes nothing', async () => {
    orgAllowsSensitive = true;
    const res = await post({ memorySensitiveOptIn: true });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('memory_sensitive_opt_in_user_u1').value, true);
    assert.ok(!touched.some((t) => t.what === 'deleteSensitive'));
});

test('sensitive opt-in OFF is stored and hard-deletes the sensitive memories', async () => {
    const res = await post({ memorySensitiveOptIn: false });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('memory_sensitive_opt_in_user_u1').value, false);
    assert.ok(touched.some((t) => t.what === 'deleteSensitive' && t.key === 'u1'));
});

test('a refused NMBRS token leaves the API mode as it was — nothing is half-saved', async () => {
    const res = await post({ nmbrsApiMode: 'rest', nmbrsEnv: 'sandbox', nmbrsToken: 'has spaces in it and more' });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /NMBRS token is invalid/);
    assert.deepStrictEqual(touched, []);
});

test('a refused AFAS token leaves the member number as it was', async () => {
    const res = await post({ afasMemberNumber: '12345', afasToken: 'not a token', afasEnvType: 'production' });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /AFAS token is not a valid AppConnector token/);
    assert.deepStrictEqual(touched, []);
});

test('the SignRequest subdomain is one DNS label, not a place to send a token', async () => {
    for (const sub of ['evil.example:8443/x?', 'team.signrequest.com', 'a b']) {
        const res = await post({ signrequestSubdomain: sub, signrequestToken: 'tok' });
        assert.strictEqual(res.statusCode, 400, sub);
        assert.ok(res.body.details.some((d) => d.path === 'body.signrequestSubdomain'));
    }
    assert.deepStrictEqual(touched, []);
    const ok = await post({ signrequestSubdomain: 'your-team' });
    assert.strictEqual(ok.statusCode, 200);
    assert.strictEqual(written('signrequest_subdomain_user_u1').value, 'your-team');
});

test('enabledApps is a list: one app as text is refused, not stored for substring matching', async () => {
    const res = await post({ enabledApps: 'gmail' });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(touched, []);
    const ok = await post({ enabledApps: ['gmail', 'google-drive'] });
    assert.strictEqual(ok.statusCode, 200);
    assert.deepStrictEqual(written('enabled_apps_user_u1').value, ['gmail', 'google-drive']);
});

test('disabledApps (the apps switched off in the picker) is stored next to enabledApps, and is a list', async () => {
    const res = await post({ disabledApps: 'outlook' });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(touched, []);
    const ok = await post({ enabledApps: ['gmail'], disabledApps: ['outlook'] });
    assert.strictEqual(ok.statusCode, 200);
    assert.deepStrictEqual(written('enabled_apps_user_u1').value, ['gmail']);
    assert.deepStrictEqual(written('disabled_apps_user_u1').value, ['outlook']);
    touched.length = 0;
    const cleared = await post({ disabledApps: null });
    assert.strictEqual(cleared.statusCode, 200);
    assert.strictEqual(written('disabled_apps_user_u1').value, null);
});

test('the YouTrack URL has to be an http(s) address', async () => {
    const res = await post({ youtrackUrl: 'yourcompany.youtrack.cloud' });
    assert.strictEqual(res.statusCode, 400);
    const ok = await post({ youtrackUrl: 'https://yourcompany.youtrack.cloud' });
    assert.strictEqual(ok.statusCode, 200);
});

test('a learning path outside the list, or a reset as text, is refused instead of ignored', async () => {
    for (const body of [{ learningPath: 'Builder' }, { learningProgressReset: 'true' }, { simpleMode: 'false' }]) {
        const res = await post(body);
        assert.strictEqual(res.statusCode, 400, JSON.stringify(body));
    }
    assert.deepStrictEqual(touched, []);
});

test('a misspelled key is refused, and the legacy EU switch says where EU mode lives now', async () => {
    const typo = await post({ firefliesApikey: 'k' });
    assert.strictEqual(typo.statusCode, 400);
    const eu = await post({ userEuModeEnabled: true });
    assert.strictEqual(eu.statusCode, 400);
    assert.match(eu.body.error, /Privacy Shield/);
    assert.deepStrictEqual(touched, []);
});

test('a too-large learning blob is refused before the other fields are written', async () => {
    const res = await post({ simpleMode: true, learningProgress: { lesson: 'x'.repeat(2000) } });
    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('disconnect still clears with empty strings', async () => {
    const res = await post({ afasMemberNumber: '', afasToken: '', afasEnvType: '' });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(touched.map((t) => [t.key, t.value]), [
        ['afas_member_number_user_u1', ''],
        ['afas_token_user_u1', ''],
        ['afas_env_type_user_u1', ''],
    ]);
});

test('a new NMBRS connection cannot start on SOAP: refused whole, nothing written', async () => {
    const res = await post({ nmbrsApiMode: 'soap', nmbrsEnv: 'production', nmbrsSubdomain: 'mycompany', nmbrsEmail: 'a@b.nl', nmbrsToken: 'abcdefghijklmnop1234' });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.code, 'nmbrs_soap_retired');
    assert.deepStrictEqual(touched, []);
    const tokenOnly = await post({ nmbrsToken: 'abcdefghijklmnop1234' });
    assert.strictEqual(tokenOnly.statusCode, 400);
});

test('a connection that already uses SOAP keeps editing it; clearing is always allowed', async () => {
    secretStore.nmbrs_subdomain_user_u1 = 'mycompany';
    secretStore.nmbrs_token_user_u1 = 'abcdefghijklmnop1234';
    assert.strictEqual((await post({ nmbrsApiMode: 'soap', nmbrsToken: 'zyxwvutsrqponmlk9876' })).statusCode, 200);
    assert.strictEqual(written('nmbrs_token_user_u1').value, 'zyxwvutsrqponmlk9876');
    delete secretStore.nmbrs_subdomain_user_u1;
    assert.strictEqual((await post({ nmbrsToken: '', nmbrsSubdomain: '', nmbrsApiMode: '' })).statusCode, 200);
});

test('the NMBRS form as the settings screen sends it is accepted and stored lowercased', async () => {
    secretStore.nmbrs_subdomain_user_u1 = 'mycompany';
    secretStore.nmbrs_token_user_u1 = 'abcdefghijklmnop1234';
    const res = await post({ nmbrsApiMode: 'SOAP', nmbrsEnv: 'production', nmbrsSubdomain: 'mycompany', nmbrsEmail: 'a@b.nl', nmbrsToken: 'abcdefghijklmnop1234' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('nmbrs_api_mode_user_u1').value, 'soap');
});

test('the NMBRS REST settings (subscription key, client id and secret) are stored; a header-breaking value is refused whole', async () => {
    const ok = await post({ nmbrsApiMode: 'rest', nmbrsSubscriptionKey: '30d05593229f49c18856be06ebc47b24', nmbrsClientId: '7xr7NV9yqcUz*r2C$ey6', nmbrsClientSecret: 's3cr3t-s3cr3t-s3cr3t' });
    assert.strictEqual(ok.statusCode, 200);
    assert.strictEqual(written('nmbrs_subscription_key_user_u1').value, '30d05593229f49c18856be06ebc47b24');
    assert.strictEqual(written('nmbrs_client_id_user_u1').value, '7xr7NV9yqcUz*r2C$ey6');
    touched.length = 0;
    const bad = await post({ nmbrsApiMode: 'rest', nmbrsSubscriptionKey: 'abc\r\nX-Evil: 1 padding padding', nmbrsClientId: 'id' });
    assert.strictEqual(bad.statusCode, 400);
    assert.deepStrictEqual(touched, []);
});

test('changing or removing the NMBRS connection forgets the lists cached under it; other settings do not', async () => {
    clearedNmbrsCache.length = 0;
    assert.strictEqual((await post({ nmbrsToken: '' })).statusCode, 200);
    assert.deepStrictEqual(clearedNmbrsCache, ['u1'], 'removing the token clears the cache of that user');
    clearedNmbrsCache.length = 0;
    assert.strictEqual((await post({ afasEnvType: '' })).statusCode, 200);
    assert.deepStrictEqual(clearedNmbrsCache, []);
});

// ── Firebird database ──────────────────────────────────────────────────
test('a Firebird host with a scheme or a path is refused and nothing is saved', async () => {
    for (const firebirdHost of ['tcp://db.internal', 'db.internal/atrium', 'db internal']) {
        const res = await post({ firebirdHost });
        assert.strictEqual(res.statusCode, 400, firebirdHost);
        assert.match(res.body.error, /Firebird server is invalid/);
    }
    assert.deepStrictEqual(touched, []);
});

test('a Windows database path is accepted and stored as typed', async () => {
    const res = await post({
        firebirdHost: 'db.internal', firebirdPort: 3050, firebirdDatabase: 'C:\\Data\\Atrium.fdb',
        firebirdUser: 'READER', firebirdPassword: ' pass word ', firebirdCharset: 'WIN1252',
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('firebird_database_user_u1').value, 'C:\\Data\\Atrium.fdb');
    assert.strictEqual(written('firebird_port_user_u1').value, '3050');
    assert.strictEqual(written('firebird_password_user_u1').value, ' pass word ');
    assert.strictEqual(written('firebird_charset_user_u1').value, 'WIN1252');
});

test('a Firebird port outside 1..65535 is refused; an empty port means the default', async () => {
    assert.strictEqual((await post({ firebirdPort: 70000 })).statusCode, 400);
    assert.strictEqual((await post({ firebirdPort: '0' })).statusCode, 400);
    touched.length = 0;
    const res = await post({ firebirdPort: '' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('firebird_port_user_u1').value, '');
});

test('a Firebird user with a separator is refused', async () => {
    const res = await post({ firebirdUser: 'dom\\reader' });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /Firebird user is invalid/);
});

// ── Frappe CRM ─────────────────────────────────────────────────────────
test('a Frappe CRM connection is saved as typed; a key with a colon is refused and nothing is saved', async () => {
    const bad = await post({ frappeCrmUrl: 'https://crm.example.com', frappeCrmApiKey: 'key:withcolon', frappeCrmApiSecret: 's3cret' });
    assert.strictEqual(bad.statusCode, 400);
    assert.match(bad.body.error, /Frappe CRM API key is invalid/);
    assert.deepStrictEqual(touched, []);
    const res = await post({ frappeCrmUrl: ' https://crm.example.com ', frappeCrmApiKey: 'abc123', frappeCrmApiSecret: 's3cret' });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(written('frappe_crm_url_user_u1').value, 'https://crm.example.com');
    assert.strictEqual(written('frappe_crm_api_key_user_u1').value, 'abc123');
    assert.strictEqual(written('frappe_crm_api_secret_user_u1').value, 's3cret');
});
