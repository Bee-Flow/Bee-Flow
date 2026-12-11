'use strict';

/**
 * Journey: password and PIN accounts move to OPAQUE v2, end to end.
 *
 * The client side is what the browser and the phone run: @serenity-kit/opaque for the protocol,
 * shared/opaqueKeys for the one wrap format, shared/pqSeal for the transport seal. The server is
 * the real one on PGlite: the routes, the session store, the user rows.
 *
 *   - a legacy sign-in offers the move; the client registers and wraps the same DEK; the next
 *     sign-in over OPAQUE hands the session that same DEK;
 *   - the old password route keeps working for the account during the retention window; after it
 *     the account gets the generic 401, and an unsealed client gets 426 once the window closed;
 *   - the daily wipe removes the legacy material past retention, and OPAQUE still signs in;
 *   - an unknown name answers like a real one, also after a restart (the setup is stored);
 *   - an encryption PIN is set up, unlocked and recovered with the client's own recovery wrap;
 *   - the first OPAQUE version answers 410.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test journeys/opaque.journey.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const opaque = require('@serenity-kit/opaque');

const { openWorld } = require('./journeyWorld.testkit');
const kit = require('../auth/pqSeal/sealedRoutes.testkit');
const transition = require('../security/cryptoTransition.mts');
const serverSetup = require('../auth/opaqueServerSetup.mts');
const { wipeRetiredLegacyMaterial } = require('../auth/opaqueLegacyWipe.mts');
const { defaultSealer } = require('../auth/sessionSeal');
const keys = require('../shared/opaqueKeys/index.mjs');

const ORG = 'org-opaque';
const PW = {
    anna: 'Juniper-lantern-4417!',
    bert: 'Copper-meadow-8823!',
    pin: 'Saffron-signal-3159!',
    pinCode: 'orbit-pin-271828',
    pinNext: 'harbour-pin-314159',
    bertNext: 'Velvet-quarry-5521!',
    annaNext: 'Lantern-harbour-6604!',
};

/** @type {Awaited<ReturnType<typeof openWorld>>} */
let world;
/** @type {ReturnType<typeof kit.sealClock>} */
let seal;

const random = (/** @type {number} */ n) => new Uint8Array(crypto.randomBytes(n));

before(async () => {
    world = await openWorld({ mounts: ['auth'] });
    await world.seedOrg({ id: ORG, name: 'Opaque org' });
    await world.seedUser({ id: 'op-anna', password: PW.anna, organizationId: ORG, orgRole: 'member' });
    await world.seedUser({ id: 'op-bert', password: PW.bert, organizationId: ORG, orgRole: 'member' });
    await world.seedUser({ id: 'op-pin', password: PW.pin, organizationId: ORG, orgRole: 'member' });
    await opaque.ready;
    seal = kit.sealClock();
    await transition.start();
    await serverSetup.loadServerSetup();
}, { timeout: 120_000 });

after(async () => {
    seal?.restore();
    await transition.stop();
    transition.__resetForTests(null);
    await world?.close();
});

/** @param {import('./journeyWorld.testkit').Actor} actor */
const sealedFor = (actor) => kit.sealedClient({ call: (method, url, opts) => actor.call(method, url, opts), now: () => seal.clock.now });

/** A sealed password sign-in on the old route. @param {string} username @param {string} password */
async function legacyLogin(username, password) {
    const actor = world.actor(username, null);
    const client = sealedFor(actor);
    const answer = await client.request('auth.admin-login', 'POST', '/auth/admin-login', { username, password });
    return { actor, client, answer };
}

/** The stored session of `actor`: its id and the row as kept. @param {import('./journeyWorld.testkit').Actor} actor */
async function storedSession(actor) {
    const cookie = actor.cookie();
    assert.ok(cookie, 'the actor has a session');
    const signed = decodeURIComponent(cookie.slice('connect.sid='.length));
    const sid = signed.slice(2, signed.lastIndexOf('.'));
    const row = (await world.pg.query('SELECT sess FROM user_sessions WHERE sid = $1', [sid])).rows[0];
    assert.ok(row, 'the session is stored');
    return { sid, sess: typeof row.sess === 'string' ? JSON.parse(row.sess) : row.sess };
}

/** The DEK the session of `actor` holds, as the store keeps it (opened). @param {import('./journeyWorld.testkit').Actor} actor */
async function sessionDek(actor) {
    const { sid, sess } = await storedSession(actor);
    return defaultSealer().unsealFields(sid, sess).encryptionKey ?? null;
}

/** The session as an identity provider's sign-in leaves it: no key yet. @param {import('./journeyWorld.testkit').Actor} actor */
async function dropSessionDek(actor) {
    const { sid, sess } = await storedSession(actor);
    delete sess.encryptionKey;
    await world.pg.query('UPDATE user_sessions SET sess = $2 WHERE sid = $1', [sid, JSON.stringify(sess)]);
}

/** @param {string} id */
const userRow = async (id) => (await world.pg.query('SELECT * FROM users WHERE id = $1', [id])).rows[0];

/**
 * Register an OPAQUE password and wrap the DEK under it: the move after a legacy sign-in, or a change.
 * @param {ReturnType<typeof sealedFor>} client @param {string} password @param {string} dekB64
 */
async function registerOpaque(client, password, dekB64) {
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password });
    const started = await client.request('opaque.register.start', 'POST', '/auth/opaque/v2/register/start', { registrationRequest });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({
        clientRegistrationState, registrationResponse: String(started.body.registrationResponse), password,
    });
    const dek = new Uint8Array(Buffer.from(dekB64, 'base64'));
    const wrappedDEK = keys.wrapDek(dek, keys.wrapKeyFromExport(exportKey, keys.PURPOSES.password), keys.PURPOSES.password, random);
    return client.request('opaque.register.finish', 'POST', '/auth/opaque/v2/register/finish', { registrationRecord, wrappedDEK });
}

/**
 * A sign-in over OPAQUE v2, as the client runs it. `dekFrom` is the purpose the wrapped DEK opens
 * under; the DEK goes back to the server inside the finish request under the session layer.
 * @param {string} username @param {string} password
 */
async function opaqueLogin(username, password) {
    const actor = world.actor(username, null);
    const client = sealedFor(actor);
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
    const started = await client.request('opaque.login.start', 'POST', '/auth/opaque/v2/login/start', {
        username, startLoginRequest, loginAttemptId: crypto.randomUUID(),
    });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const done = opaque.client.finishLogin({ clientLoginState, loginResponse: String(started.body.loginResponse), password });
    if (!done) return { actor, client, started, finished: null, dek: null };
    const loginId = String(started.body.loginId);
    const dek = keys.unwrapDek(started.body.wrappedDEK, keys.wrapKeyFromExport(done.exportKey, keys.PURPOSES.password), keys.PURPOSES.password);
    const sealedDEK = dek ? keys.sealDekForSession(dek, done.sessionKey, loginId, random) : null;
    const finished = await client.request('opaque.login.finish', 'POST', '/auth/opaque/v2/login/finish', {
        loginId, finishLoginRequest: done.finishLoginRequest, sealedDEK,
    });
    return { actor, client, started, finished, dek, sessionKey: done.sessionKey };
}

test('a legacy sign-in moves the account to OPAQUE, and the next sign-in hands the session the same DEK', { timeout: 120_000 }, async () => {
    const first = await legacyLogin('op-anna', PW.anna);
    assert.equal(first.answer.status, 200, JSON.stringify(first.answer.body));
    const offer = /** @type {{ dek: string } | undefined} */ (first.answer.body.opaqueMigration);
    assert.ok(offer?.dek, 'a sealed legacy sign-in offers the move, with the DEK to wrap');
    const legacyDek = await sessionDek(first.actor);
    assert.equal(offer.dek, legacyDek, 'the offered DEK is the one in the session');

    const moved = await registerOpaque(first.client, PW.anna, offer.dek);
    assert.deepEqual([moved.status, moved.sealed, moved.body.migrated], [200, true, true], JSON.stringify(moved.body));
    const row = await userRow('op-anna');
    assert.equal(row.kdfMode, 'opaque_v2');
    assert.ok(row.legacyRetiredAt, 'the retention clock starts');
    assert.ok(row.passwordHash && row.wrappedDEK, 'the legacy material stays during retention');
    assert.equal(row.opaqueSuite, keys.OPAQUE_SUITE);

    const signedIn = await opaqueLogin('op-anna', PW.anna);
    assert.deepEqual([signedIn.finished?.status, signedIn.finished?.sealed, signedIn.finished?.body.success], [200, true, true], JSON.stringify(signedIn.finished?.body));
    assert.equal(signedIn.finished?.body.sessionKey, undefined, 'the OPAQUE session key is never echoed');
    assert.equal(await sessionDek(signedIn.actor), legacyDek, 'the same DEK as before the move');
    assert.equal(signedIn.client.allSealed(), true);
    assert.ok(!signedIn.client.wireText().includes(PW.anna));
    assert.ok(signedIn.sessionKey && !signedIn.client.wireText().includes(signedIn.sessionKey));

    // A wrong password fails on the client: the server's answer never opened anything.
    const wrong = await opaqueLogin('op-anna', 'not-the-password');
    assert.equal(wrong.finished, null);
});

test('the old route serves a moved account during retention and refuses it after; an unsealed client gets 426 after the window', { timeout: 120_000 }, async () => {
    const inside = await legacyLogin('op-anna', PW.anna);
    assert.deepEqual([inside.answer.status, inside.answer.body.opaqueAccount], [200, true], JSON.stringify(inside.answer.body));

    const unsealed = await world.actor('op-anna', null).call('POST', '/auth/admin-login', { body: { username: 'op-anna', password: PW.anna }, headers: kit.CLIENT_HEADERS });
    assert.equal(unsealed.status, 200, unsealed.text);

    // Past retention: the right password on the old route reads as a wrong one.
    await world.pg.query(`UPDATE users SET "legacyRetiredAt" = now() - interval '61 days' WHERE id = 'op-anna'`);
    const late = await legacyLogin('op-anna', PW.anna);
    assert.equal(late.answer.status, 401, JSON.stringify(late.answer.body));
    const wrong = await legacyLogin('op-anna', 'not-the-password');
    assert.deepEqual(Object.keys(late.answer.body).sort(), Object.keys(wrong.answer.body).sort());

    seal.afterWindow();
    try {
        const old = await world.anonymous().call('POST', '/auth/admin-login', { body: { username: 'op-anna', password: PW.anna }, headers: kit.CLIENT_HEADERS });
        assert.equal(old.status, 426, old.text);
        assert.equal(old.body.code, 'client_update_required');
        const current = await opaqueLogin('op-anna', PW.anna);
        assert.equal(current.finished?.status, 200, JSON.stringify(current.finished?.body));
    } finally {
        seal.backInWindow();
    }
});

test('the wipe removes the legacy material past retention, and OPAQUE still opens the same DEK', { timeout: 120_000 }, async () => {
    const before = await userRow('op-anna');
    const dekBefore = (await opaqueLogin('op-anna', PW.anna)).dek;
    assert.ok(dekBefore);

    // Bert moved just now: inside retention, left alone.
    const bert = await legacyLogin('op-bert', PW.bert);
    const bertOffer = /** @type {{ dek: string }} */ (bert.answer.body.opaqueMigration);
    assert.equal((await registerOpaque(bert.client, PW.bert, bertOffer.dek)).status, 200);

    const wiped = await wipeRetiredLegacyMaterial();
    assert.ok(wiped >= 1);
    const after = await userRow('op-anna');
    assert.ok(before.passwordHash && before.wrappedDEK);
    assert.deepEqual([after.passwordHash, after.wrappedDEK, after.kekSalt], [null, null, null]);
    assert.ok(after.opaqueRecord && after.opaqueWrappedDEK, 'the OPAQUE material stays');
    const kept = await userRow('op-bert');
    assert.ok(kept.passwordHash && kept.wrappedDEK, 'an account inside retention keeps its legacy material');

    const again = await opaqueLogin('op-anna', PW.anna);
    assert.equal(again.finished?.status, 200);
    assert.deepEqual(again.dek, dekBefore);
});

test('an unknown name answers like a real one, also after a restart that reads the stored setup', { timeout: 120_000 }, async () => {
    const shape = (/** @type {Record<string, unknown>} */ body) => Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === 'string' ? `string:${v.length}` : JSON.stringify(Object.keys(/** @type {object} */ (v)).sort())]));
    const startFor = async (/** @type {string} */ username) => {
        const client = sealedFor(world.anonymous());
        const { startLoginRequest } = opaque.client.startLogin({ password: 'whatever-it-is' });
        const res = await client.request('opaque.login.start', 'POST', '/auth/opaque/v2/login/start', { username, startLoginRequest });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        return res.body;
    };
    const real = await startFor('op-anna');
    const legacy = await startFor('op-pin');
    const ghost = await startFor('op-nobody');
    assert.deepEqual(shape(ghost), shape(real));
    assert.deepEqual(shape(legacy), shape(real));
    assert.ok(keys.isV2Envelope(ghost.wrappedDEK));
    assert.deepEqual((await startFor('op-nobody')).wrappedDEK, ghost.wrappedDEK, 'the same stand-in every time');
    assert.notDeepEqual((await startFor('op-someone-else')).wrappedDEK, ghost.wrappedDEK);

    // The absent account cannot finish, even with a protocol-valid message.
    const absent = await opaqueLogin('op-nobody', 'whatever-it-is');
    assert.equal(absent.finished, null, 'the dummy answer does not verify on the client');

    // A restart: the setup comes back from the config store, the stand-in stays, the records open.
    serverSetup.__resetForTests();
    await serverSetup.loadServerSetup();
    assert.equal(serverSetup.setupSource(), 'stored');
    assert.deepEqual((await startFor('op-nobody')).wrappedDEK, ghost.wrappedDEK);
    assert.equal((await opaqueLogin('op-anna', PW.anna)).finished?.status, 200, 'a record registered before the restart still signs in');
});

test('an encryption PIN is set up, unlocked and recovered over OPAQUE v2; the old PIN route sends an old client to update', { timeout: 120_000 }, async () => {
    // An account an identity provider made, signed in and without a key yet. (Its sign-in is the
    // provider's callback; the password route stands in for it here, then the row and the session
    // are put where that callback leaves them.)
    const first = await legacyLogin('op-pin', PW.pin);
    assert.equal(first.answer.status, 200, JSON.stringify(first.answer.body));
    await world.pg.query(`UPDATE users SET provider = 'microsoft', auto_provisioned = true, "wrappedDEK" = NULL, "kekSalt" = NULL,
        "recoveryWrappedDEK" = NULL, "recoverySalt" = NULL WHERE id = 'op-pin'`);
    await dropSessionDek(first.actor);
    const status = await first.client.request('opaque.pin.login.start', 'POST', '/auth/opaque/v2/pin/login/start', { startLoginRequest: opaque.client.startLogin({ password: PW.pinCode }).startLoginRequest });
    assert.deepEqual(status.body, { needsSetup: true });

    // Set up: the client makes the DEK, the recovery key and its salt.
    const dek = random(keys.DEK_BYTES);
    const recovery = keys.generateRecoveryKey(random);
    const salt = random(keys.RECOVERY_SALT_BYTES);
    const reg = opaque.client.startRegistration({ password: PW.pinCode });
    const regStart = await first.client.request('opaque.pin.register.start', 'POST', '/auth/opaque/v2/pin/register/start', { registrationRequest: reg.registrationRequest });
    assert.equal(regStart.status, 200, JSON.stringify(regStart.body));
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({ clientRegistrationState: reg.clientRegistrationState, registrationResponse: String(regStart.body.registrationResponse), password: PW.pinCode });
    const set = await first.client.request('opaque.pin.register.finish', 'POST', '/auth/opaque/v2/pin/register/finish', {
        registrationRecord,
        wrappedDEK: keys.wrapDek(dek, keys.wrapKeyFromExport(exportKey, keys.PURPOSES.pin), keys.PURPOSES.pin, random),
        recoveryWrappedDEK: keys.wrapDek(dek, keys.recoveryWrapKey(recovery.raw, salt), keys.PURPOSES.recovery, random),
        recoverySalt: keys.toHex(salt),
        sessionDek: Buffer.from(dek).toString('base64'),
    });
    assert.deepEqual([set.status, set.sealed, set.body.success], [200, true, true], JSON.stringify(set.body));
    assert.equal(await sessionDek(first.actor), Buffer.from(dek).toString('base64'));
    const row = await userRow('op-pin');
    assert.equal(row.kdfMode, 'opaque_v2');
    assert.equal(row.ssoRecoverySalt, keys.toHex(salt), '/pin/register/finish writes the salt the recovery opens with');

    // Unlock, from a session without the key.
    await dropSessionDek(first.actor);
    const next = first;
    const login = opaque.client.startLogin({ password: PW.pinCode });
    const started = await next.client.request('opaque.pin.login.start', 'POST', '/auth/opaque/v2/pin/login/start', { startLoginRequest: login.startLoginRequest });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const done = opaque.client.finishLogin({ clientLoginState: login.clientLoginState, loginResponse: String(started.body.loginResponse), password: PW.pinCode });
    assert.ok(done);
    const opened = keys.unwrapDek(started.body.wrappedDEK, keys.wrapKeyFromExport(done.exportKey, keys.PURPOSES.pin), keys.PURPOSES.pin);
    assert.deepEqual(opened, dek);
    const loginId = String(started.body.loginId);
    const unlocked = await next.client.request('opaque.pin.login.finish', 'POST', '/auth/opaque/v2/pin/login/finish', {
        loginId, finishLoginRequest: done.finishLoginRequest, sealedDEK: keys.sealDekForSession(opened, done.sessionKey, loginId, random),
    });
    assert.deepEqual([unlocked.status, unlocked.body.success, unlocked.body.sessionKey], [200, true, undefined], JSON.stringify(unlocked.body));
    assert.equal(await sessionDek(next.actor), Buffer.from(dek).toString('base64'));
    assert.ok(!next.client.wireText().includes(PW.pinCode));

    // The old PIN route cannot open this key: an old client is told to update.
    const old = await next.client.request('auth.sso-encryption-unlock', 'POST', '/auth/sso-encryption-unlock', { pin: PW.pinCode });
    assert.deepEqual([old.status, old.body.code], [426, 'client_update_required'], JSON.stringify(old.body));

    // Recovery with the key the client made: the server opens the client's wrap, same DEK.
    await dropSessionDek(first.actor);
    const lost = first;
    const recovered = await lost.client.request('auth.sso-recovery', 'POST', '/auth/sso-recovery', { recoveryKey: recovery.formatted, newPin: PW.pinNext });
    assert.deepEqual([recovered.status, recovered.body.success], [200, true], JSON.stringify(recovered.body));
    assert.equal(await sessionDek(lost.actor), Buffer.from(dek).toString('base64'), 'the recovered DEK is the one the client made');
    assert.ok(!lost.client.wireText().includes(recovery.formatted));
});

test('the first OPAQUE version answers 410, so an old phone falls back to the routes it knows', async () => {
    for (const path of ['/auth/opaque/login/start', '/auth/opaque/pin/login/start', '/auth/opaque/register/finish']) {
        const res = await world.anonymous().call('POST', path, { body: {} });
        assert.deepEqual([res.status, res.body?.code], [410, 'opaque_v1_retired'], `${path}: ${res.text}`);
    }
});

test('a malformed finish is refused by name; a password change needs the OPAQUE proof and wipes the legacy material', { timeout: 120_000 }, async () => {
    const legacySession = await legacyLogin('op-bert', PW.bert);
    assert.equal(legacySession.answer.body.opaqueAccount, true);
    const misspelled = await legacySession.client.request('opaque.login.finish', 'POST', '/auth/opaque/v2/login/finish', { loginld: 'x', finishLoginRequest: 'y' });
    assert.equal(misspelled.status, 400, JSON.stringify(misspelled.body));
    const noKey = await legacySession.client.request('opaque.register.finish', 'POST', '/auth/opaque/v2/register/finish', { registrationRecord: 'r', wrappedDEK: null });
    assert.deepEqual([noKey.status, noKey.body.code], [400, 'wrapped_dek_required'], JSON.stringify(noKey.body));

    const opened = await opaqueLogin('op-bert', PW.bert);
    assert.ok(opened.dek);
    const dekB64 = Buffer.from(opened.dek).toString('base64');
    // The old password proven on the old route is not the OPAQUE proof a change needs.
    const refused = await registerOpaque(legacySession.client, PW.bertNext, dekB64);
    assert.deepEqual([refused.status, refused.body.code], [403, 'reauth_required'], JSON.stringify(refused.body));

    const changed = await registerOpaque(opened.client, PW.bertNext, dekB64);
    assert.deepEqual([changed.status, changed.body.success], [200, true], JSON.stringify(changed.body));
    const row = await userRow('op-bert');
    assert.deepEqual([row.passwordHash, row.wrappedDEK, row.kdfMode], [null, null, 'opaque_v2'], 'a change wipes the legacy material at once');
    assert.equal((await opaqueLogin('op-bert', PW.bert)).finished, null, 'the old password no longer opens');
    const next = await opaqueLogin('op-bert', PW.bertNext);
    assert.equal(next.finished?.status, 200);
    assert.deepEqual(next.dek, opened.dek, 'the same DEK under the new password');
    assert.equal((await legacyLogin('op-bert', PW.bert)).answer.status, 401);
});

test('inside a session, an OPAQUE proof of the current password allows the change without a new sign-in', { timeout: 120_000 }, async () => {
    const signedIn = await opaqueLogin('op-anna', PW.anna);
    assert.equal(signedIn.finished?.status, 200);
    const dekB64 = Buffer.from(/** @type {Uint8Array} */ (signedIn.dek)).toString('base64');
    // The proof of the sign-in has gone stale.
    const { sid, sess } = await storedSession(signedIn.actor);
    sess.opaqueLoginAt = Date.now() - 60 * 60_000;
    await world.pg.query('UPDATE user_sessions SET sess = $2 WHERE sid = $1', [sid, JSON.stringify(sess)]);
    assert.equal((await registerOpaque(signedIn.client, PW.annaNext, dekB64)).body.code, 'reauth_required');

    /** The re-authentication: login/start and a finish marked `reauth`, in this session. @param {string} username @param {string} password */
    const reauth = async (username, password) => {
        const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
        const started = await signedIn.client.request('opaque.login.start', 'POST', '/auth/opaque/v2/login/start', { username, startLoginRequest });
        const done = opaque.client.finishLogin({ clientLoginState, loginResponse: String(started.body.loginResponse), password });
        assert.ok(done, 'the password opens on the client');
        return signedIn.client.request('opaque.login.finish', 'POST', '/auth/opaque/v2/login/finish', {
            loginId: String(started.body.loginId), finishLoginRequest: done.finishLoginRequest, reauth: true,
        });
    };
    // Another account's password proves nothing about this session.
    const other = await reauth('op-bert', PW.bertNext);
    assert.equal(other.status, 401, JSON.stringify(other.body));

    const cookieBefore = signedIn.actor.cookie();
    const proven = await reauth('op-anna', PW.anna);
    assert.deepEqual([proven.status, proven.body.success], [200, true], JSON.stringify(proven.body));
    assert.equal(signedIn.actor.cookie(), cookieBefore, 'the same session: no new sign-in, no second factor again');
    assert.equal(await sessionDek(signedIn.actor), dekB64, 'the key in the session is untouched');

    const changed = await registerOpaque(signedIn.client, PW.annaNext, dekB64);
    assert.deepEqual([changed.status, changed.body.success], [200, true], JSON.stringify(changed.body));
    assert.equal((await opaqueLogin('op-anna', PW.annaNext)).finished?.status, 200);
});
