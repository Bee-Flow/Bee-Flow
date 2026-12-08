'use strict';

/**
 * Journey: signing in and handling keys through the transport seal, end to end.
 *
 * The client is the one the browser and the phone run (shared/pqSeal/client.mjs): it asks the
 * real GET /auth/pq/key for the server's key, seals each request to it and opens each answer.
 * The server is the real one: the stored keyring, the real routes, the real session.
 *
 * Per family of sealed routes a request does its work and nothing readable crosses the wire:
 *   - first setup, sign-in, signup;
 *   - change password, reset password;
 *   - the encryption PIN: set, unlock, change, recover;
 *   - the second factor: enrol, recovery codes, the second step of a sign-in;
 *   - an administrator creating a user and setting a password.
 *
 * And the window: an unsealed sign-in works and is counted while the crypto transition window
 * is open; after it the server answers 426 `client_update_required`, and a sealed one still works.
 *
 * Run: cd server && npm run test:journeys (or node --require ./testUtils/registerFeatures.js --test journeys/sealedRoutes.journey.test.js)
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const otplib = require('otplib');

const { openWorld } = require('./journeyWorld.testkit');
const kit = require('../auth/pqSeal/sealedRoutes.testkit');
const transition = require('../security/cryptoTransition.mts');

const ORG = 'org-sealed';
const PW = {
    operator: 'Harbour-Violet-5512!',
    admin: 'Amber-quarry-2209!',
    member: 'Birch-tunnel-3381!',
    memberNext: 'Velvet-signal-7745!',
    memberReset: 'Copper-island-6638!',
    pin: 'Lantern-orbit-4821!',
    mfa: 'Quartz-meadow-7313!',
    hire: 'Saffron-bridge-9154!',
    hireNext: 'Pewter-garden-2077!',
    signup: 'Indigo-harvest-8846!',
};

/** @type {Awaited<ReturnType<typeof openWorld>>} */
let world;
/** @type {ReturnType<typeof kit.sealClock>} */
let seal;
/** @type {Array<{ email: string, resetUrl: string }>} */
const resetMails = [];

before(async () => {
    world = await openWorld({ mounts: ['auth'] });
    await world.seedOrg({ id: ORG, name: 'Sealed org' });
    await world.seedUser({ id: 'seal-admin', password: PW.admin, organizationId: ORG, orgRole: 'org_admin' });
    await world.seedUser({ id: 'seal-member', password: PW.member, organizationId: ORG, orgRole: 'member', email: 'seal-member@journey.test' });
    await world.seedUser({ id: 'seal-pin', password: PW.pin, organizationId: ORG, orgRole: 'member' });
    await world.seedUser({ id: 'seal-mfa', password: PW.mfa, organizationId: ORG, orgRole: 'member' });
    const emailService = require('../utils/emailService');
    world.swaps.swap(emailService, 'sendPasswordResetEmail', async (/** @type {any} */ mail) => { resetMails.push(mail); return { success: true }; });
    // The window opens at the clock's time, on the real config store.
    seal = kit.sealClock();
    await transition.start();
}, { timeout: 120_000 });

after(async () => {
    seal?.restore();
    await transition.stop();
    transition.__resetForTests(null);
    await world?.close();
});

/** The sealed client of one actor: its requests carry the actor's session cookie. @param {import('./journeyWorld.testkit').Actor} actor */
const sealedFor = (actor) => kit.sealedClient({ call: (method, url, opts) => actor.call(method, url, opts), now: () => seal.clock.now });

/** A sealed sign-in; the actor carries the session. @param {string} username @param {string} password */
async function sealedLogin(username, password) {
    const actor = world.actor(username, null);
    const client = sealedFor(actor);
    const answer = await client.request('auth.admin-login', 'POST', '/auth/admin-login', { username, password });
    return { actor, client, answer };
}

/** Everything of `client` crossed sealed, and none of `secrets` is readable in it. @param {ReturnType<typeof sealedFor>} client @param {Array<string | undefined>} secrets */
function assertNothingReadable(client, secrets) {
    assert.equal(client.allSealed(), true, 'a request or an answer crossed without a seal');
    const text = client.wireText();
    for (const secret of secrets) {
        assert.ok(secret, 'the secret to look for is missing');
        assert.ok(!text.includes(String(secret)), `"${String(secret).slice(0, 6)}…" is readable on the wire`);
    }
}

/** The code an authenticator app shows for `secret` now (the app accepts the short secrets the server issues). @param {string} secret */
const totp = (secret) => otplib.generateSync({ secret, guardrails: otplib.createGuardrails({ MIN_SECRET_BYTES: 1 }) });

const authenticated = async (/** @type {import('./journeyWorld.testkit').Actor} */ actor) => (await actor.call('GET', '/auth/user')).body?.authenticated === true;

test('first setup, sign-in and signup go through the seal', { timeout: 120_000 }, async () => {
    // The installation's first password.
    const setup = sealedFor(world.anonymous());
    const done = await setup.request('auth.setup', 'POST', '/auth/setup', { password: PW.operator });
    assert.deepEqual([done.status, done.sealed, done.body.success], [200, true, true], JSON.stringify(done.body));
    assert.ok(done.body.recoveryKey, 'the recovery key of the new account comes back, once');
    assertNothingReadable(setup, [PW.operator, done.body.recoveryKey]);

    // Sign in with it: the session is the actor's from here on.
    const operator = await sealedLogin('admin', PW.operator);
    assert.deepEqual([operator.answer.status, operator.answer.sealed, operator.answer.body.success], [200, true, true], JSON.stringify(operator.answer.body));
    assert.equal(await authenticated(operator.actor), true);
    assertNothingReadable(operator.client, [PW.operator]);

    // A wrong password is refused inside the seal: the status is the one the route gave.
    const wrong = await sealedLogin('seal-member', 'not-the-password');
    assert.deepEqual([wrong.answer.status, wrong.answer.sealed], [401, true]);
    assert.equal(wrong.client.allSealed(), true);
    assert.equal(await authenticated(wrong.actor), false);

    // A new account.
    const signup = sealedFor(world.anonymous());
    const made = await signup.request('auth.signup', 'POST', '/auth/signup', {
        username: 'seal-newcomer', password: PW.signup, email: 'seal-newcomer@journey.test', displayName: 'New Comer', newOrgName: 'Newcomer org',
    });
    assert.deepEqual([made.status, made.sealed], [200, true], JSON.stringify(made.body));
    assertNothingReadable(signup, [PW.signup, 'seal-newcomer@journey.test']);
    const row = (await world.pg.query('SELECT id FROM users WHERE username = $1', ['seal-newcomer'])).rows[0];
    assert.ok(row, 'the account exists');
});

test('change password and reset password go through the seal', { timeout: 120_000 }, async () => {
    const member = await sealedLogin('seal-member', PW.member);
    assert.equal(member.answer.status, 200, JSON.stringify(member.answer.body));

    const changed = await member.client.request('auth.change-password', 'POST', '/auth/change-password', { oldPassword: PW.member, newPassword: PW.memberNext });
    assert.deepEqual([changed.status, changed.sealed, changed.body.success], [200, true, true], JSON.stringify(changed.body));
    assertNothingReadable(member.client, [PW.member, PW.memberNext]);
    assert.equal((await sealedLogin('seal-member', PW.member)).answer.status, 401, 'the old password is refused');
    assert.equal((await sealedLogin('seal-member', PW.memberNext)).answer.status, 200, 'the new one signs in');

    // The reset link from the mail, redeemed through the seal.
    const asked = await world.anonymous().call('POST', '/auth/forgot-password', { body: { email: 'seal-member@journey.test' } });
    assert.equal(asked.status, 200, asked.text);
    const token = new URL(resetMails[0].resetUrl).searchParams.get('reset');
    assert.ok(token);
    const reset = sealedFor(world.anonymous());
    const redeemed = await reset.request('auth.reset-password', 'POST', '/auth/reset-password', { token, newPassword: PW.memberReset });
    assert.deepEqual([redeemed.status, redeemed.sealed, redeemed.body.success], [200, true, true], JSON.stringify(redeemed.body));
    assertNothingReadable(reset, [token, PW.memberReset]);
    assert.equal((await sealedLogin('seal-member', PW.memberReset)).answer.status, 200, 'the password from the reset signs in');
});

test('the encryption PIN is set, used, changed and recovered through the seal', { timeout: 120_000 }, async () => {
    const { actor, client, answer } = await sealedLogin('seal-pin', PW.pin);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));

    const set = await client.request('auth.sso-encryption-setup', 'POST', '/auth/sso-encryption-setup', { pin: 'first-pin-271828' });
    assert.deepEqual([set.status, set.sealed, set.body.success], [200, true, true], JSON.stringify(set.body));
    assert.ok(set.body.recoveryKey);

    const unlocked = await client.request('auth.sso-encryption-unlock', 'POST', '/auth/sso-encryption-unlock', { pin: 'first-pin-271828' });
    assert.deepEqual([unlocked.status, unlocked.sealed, unlocked.body.success], [200, true, true], JSON.stringify(unlocked.body));
    const refused = await client.request('auth.sso-encryption-unlock', 'POST', '/auth/sso-encryption-unlock', { pin: 'not-the-pin-000' });
    assert.deepEqual([refused.status, refused.sealed], [401, true]);

    const changed = await client.request('auth.sso-change-pin', 'POST', '/auth/sso-change-pin', { oldPin: 'first-pin-271828', newPin: 'second-pin-314159' });
    assert.deepEqual([changed.status, changed.sealed, changed.body.success], [200, true, true], JSON.stringify(changed.body));
    assert.ok(changed.body.recoveryKey);

    const recovered = await client.request('auth.sso-recovery', 'POST', '/auth/sso-recovery', { recoveryKey: changed.body.recoveryKey, newPin: 'third-pin-161803' });
    assert.deepEqual([recovered.status, recovered.sealed, recovered.body.success], [200, true, true], JSON.stringify(recovered.body));
    assert.ok(recovered.body.recoveryKey);

    assertNothingReadable(client, [PW.pin, 'first-pin-271828', 'second-pin-314159', 'third-pin-161803', set.body.recoveryKey, changed.body.recoveryKey, recovered.body.recoveryKey]);
    assert.equal(await authenticated(actor), true);
});

test('a second factor is enrolled, its recovery codes replaced, and a sign-in finished through the seal', { timeout: 120_000 }, async () => {
    const { client, answer } = await sealedLogin('seal-mfa', PW.mfa);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));

    const started = await client.request('auth.mfa-setup', 'POST', '/auth/mfa/setup', {});
    assert.deepEqual([started.status, started.sealed], [200, true], JSON.stringify(started.body));
    const { secret } = started.body;
    assert.ok(secret && started.body.otpauthUrl.includes(secret));

    const enabled = await client.request('auth.mfa-enable', 'POST', '/auth/mfa/enable', { code: totp(secret) });
    assert.deepEqual([enabled.status, enabled.sealed, enabled.body.success], [200, true, true], JSON.stringify(enabled.body));
    const firstCodes = enabled.body.recoveryCodes;
    assert.ok(Array.isArray(firstCodes) && firstCodes.length > 0);

    const replaced = await client.request('auth.mfa-recovery-codes', 'POST', '/auth/mfa/recovery-codes/regenerate', { code: firstCodes[0] });
    assert.deepEqual([replaced.status, replaced.sealed, replaced.body.success], [200, true, true], JSON.stringify(replaced.body));
    const codes = replaced.body.recoveryCodes;
    assert.ok(Array.isArray(codes) && codes.length > 0 && !codes.includes(firstCodes[0]));
    assertNothingReadable(client, [PW.mfa, secret, firstCodes[0], firstCodes[1], codes[0], codes[1]]);

    // The next sign-in stops at the second step, and a recovery code finishes it.
    const again = await sealedLogin('seal-mfa', PW.mfa);
    assert.deepEqual([again.answer.status, again.answer.body.mfaRequired], [200, true], JSON.stringify(again.answer.body));
    assert.equal(await authenticated(again.actor), false);
    const finished = await again.client.request('auth.mfa-verify-login', 'POST', '/auth/mfa/verify-login', { code: codes[0] });
    assert.deepEqual([finished.status, finished.sealed, finished.body.success], [200, true, true], JSON.stringify(finished.body));
    assert.equal(await authenticated(again.actor), true);
    assertNothingReadable(again.client, [PW.mfa, codes[0]]);
});

test('an administrator creates a user and sets a new password through the seal', { timeout: 120_000 }, async () => {
    const admin = await sealedLogin('seal-admin', PW.admin);
    assert.equal(admin.answer.status, 200, JSON.stringify(admin.answer.body));

    const created = await admin.client.request('auth.user-create', 'POST', '/auth/users', {
        username: 'seal-hire', password: PW.hire, displayName: 'New Hire', email: 'seal-hire@journey.test', organizationId: ORG, orgRole: 'member',
    });
    assert.deepEqual([created.status, created.sealed, created.body.user?.id], [200, true, 'seal-hire'], JSON.stringify(created.body));
    assert.equal((await sealedLogin('seal-hire', PW.hire)).answer.status, 200, 'the new user signs in with the password they were given');

    const updated = await admin.client.request('auth.user-update', 'PUT', '/auth/users/seal-hire', { password: PW.hireNext });
    assert.deepEqual([updated.status, updated.sealed, updated.body.success], [200, true, true], JSON.stringify(updated.body));
    assertNothingReadable(admin.client, [PW.admin, PW.hire, PW.hireNext]);
    assert.equal((await sealedLogin('seal-hire', PW.hire)).answer.status, 401, 'the password the administrator replaced is refused');
    assert.equal((await sealedLogin('seal-hire', PW.hireNext)).answer.status, 200);
});

test('an unsealed sign-in works and is counted while the window is open; after it the answer is 426 and a sealed one still works', { timeout: 120_000 }, async () => {
    const before = (await kit.unsealedCounts('auth.admin-login'))['web|1.2.3'] ?? 0;
    const old = world.actor('seal-admin', null);
    const inWindow = await old.call('POST', '/auth/admin-login', { body: { username: 'seal-admin', password: PW.admin }, headers: kit.CLIENT_HEADERS });
    assert.deepEqual([inWindow.status, inWindow.body.success], [200, true], inWindow.text);
    assert.equal((await kit.unsealedCounts('auth.admin-login'))['web|1.2.3'], before + 1);

    seal.afterWindow();
    try {
        const late = await world.anonymous().call('POST', '/auth/admin-login', { body: { username: 'seal-admin', password: PW.admin }, headers: kit.CLIENT_HEADERS });
        assert.equal(late.status, 426, late.text);
        assert.equal(late.body.code, 'client_update_required');
        assert.equal((await kit.unsealedCounts('auth.admin-login'))['web|1.2.3'], before + 1, 'a refused request is not counted');

        const sealed = await sealedLogin('seal-admin', PW.admin);
        assert.deepEqual([sealed.answer.status, sealed.answer.sealed, sealed.answer.body.success], [200, true, true], JSON.stringify(sealed.answer.body));
    } finally {
        seal.backInWindow();
    }
});
