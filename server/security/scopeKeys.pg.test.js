// @typecheck
/**
 * Scope keys on a real Postgres (PGlite): members' key pairs, who reaches a key and how, pending grants, removing a
 * member, the escrow switch, rotation, and the stored key of a project that already had content.
 *
 * The service runs on its real store and the real organisation root keys (auth/orgEscrow.js); the encryption tier
 * and the audit trail are handed in.
 *
 * Run: cd server && node --test security/scopeKeys.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'scope-keys-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { makeScopeKeys, ScopeKeyUnavailable, sessionOf, scopeKid, userKid, parseScopeKid } = require('./scopeKeys.mts');
const { initDB, scopeKeyStore } = require('../stores/scopeKeyStore.mts');
const { seal, open } = require('./envelope.mts');
const { DERIVED_KEY_MARK } = require('./projectScopeKeys.mts');
const orgEscrow = require('../auth/orgEscrow');
const projectEscrow = require('../auth/projectEscrow');

/** @type {Map<string, string>} */
const tiers = new Map([['org-managed', 'managed'], ['org-zk', 'zk'], ['org-none', 'none']]);
/** @type {Array<import('./scopeKeyCore.mts').AuditEntry>} */
const audited = [];
const keys = makeScopeKeys({
    tierOf: async (orgId) => tiers.get(orgId) ?? 'none',
    audit: (entry) => { audited.push(entry); },
    log: { warn: () => {} },
});
const store = scopeKeyStore();

/** A member with a session that holds their key. */
function member(/** @type {string} */ userId) {
    return { userId, encryptionKey: crypto.randomBytes(32) };
}
/** @param {() => Promise<unknown>} fn @param {number} status @param {string} code */
async function rejectsWith(fn, status, code) {
    await assert.rejects(fn, (err) => {
        assert.strictEqual(/** @type {any} */ (err).code, code, String(err));
        assert.strictEqual(/** @type {any} */ (err).status, status);
        return true;
    });
}
let n = 0;
const fresh = (/** @type {string} */ prefix) => `${prefix}-${++n}`;

before(async () => {
    await pg.exec(`
        CREATE TABLE organizations (id TEXT PRIMARY KEY, "org_root_key" TEXT, "org_key_version" INTEGER, org_transcript_dek TEXT);
        CREATE TABLE projects (id TEXT PRIMARY KEY, organization_id TEXT DEFAULT '');
        CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO organizations (id) VALUES ('org-managed'), ('org-zk'), ('org-none'), ('org-quiet');
    `);
    await initDB();
});
after(close);
beforeEach(() => { keys.forgetKeys(); audited.length = 0; });

// ── Key ids ─────────────────────────────────────────────────────────────────

test('a key id is type, id and version; an id that does not fit is replaced by a digest of it', () => {
    assert.strictEqual(scopeKid('p', '4f2c-11', 3), 'p:4f2c-11:3');
    assert.deepStrictEqual(parseScopeKid('p:4f2c-11:3'), { type: 'p', id: '4f2c-11', version: 3 });
    const odd = scopeKid('ud', 'ann@example.test', 1);
    assert.match(odd, /^ud:h-[A-Za-z0-9_-]{43}:1$/);
    assert.notStrictEqual(odd, scopeKid('ud', 'bob@example.test', 1));
    assert.match(scopeKid('a', 'x'.repeat(200), 12), /^a:h-[A-Za-z0-9_-]{43}:12$/);
    assert.notStrictEqual(scopeKid('ud', 'h-abc', 1), 'ud:h-abc:1', 'a plain id cannot pass for a digest');
    assert.strictEqual(userKid('ann'), 'u:ann:1');
    for (const bad of ['p:x', 'zz:x:1', 'p:x:0', 'p:x:one', 'sys:ork:org']) assert.strictEqual(parseScopeKid(bad), null, bad);
});

test('sessionOf reads the asker from an express session', () => {
    const dek = crypto.randomBytes(32);
    assert.deepStrictEqual(sessionOf({ user: { id: 'ann' }, encryptionKey: dek }), { userId: 'ann', encryptionKey: dek });
    assert.strictEqual(sessionOf({ user: null }), null);
    assert.strictEqual(sessionOf(null), null);
});

// ── A member's key pair ─────────────────────────────────────────────────────

test('a member gets one key pair, its private half wrapped under their own key; asking again changes nothing', async () => {
    const ann = member(fresh('ann'));
    const first = await keys.ensureUserKemKey(ann.userId, ann.encryptionKey);
    assert.strictEqual(first.created, true);
    assert.strictEqual(first.usable, true);
    assert.strictEqual(Buffer.from(first.publicKey, 'base64url').length, 1617);
    const again = await keys.ensureUserKemKey(ann.userId, ann.encryptionKey.toString('base64'));
    assert.deepStrictEqual(again, { ...first, created: false });

    const row = await store.activeKemKey(ann.userId);
    assert.ok(row && row.privateWrap.startsWith(`e2.${userKid(ann.userId)}.`), 'the private key is stored as an envelope under the member\'s key');
    await assert.rejects(() => keys.ensureUserKemKey(ann.userId, crypto.randomBytes(8)), TypeError);
});

test('a session with another key leaves the stored pair alone; only an explicit replacement makes a new one', async () => {
    const ann = member(fresh('ann'));
    const bob = member(fresh('bob'));
    const first = await keys.ensureUserKemKey(ann.userId, ann.encryptionKey);
    await keys.ensureUserKemKey(bob.userId, bob.encryptionKey);
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId, bob.userId] });

    const otherKey = crypto.randomBytes(32);
    const kept = await keys.ensureUserKemKey(ann.userId, otherKey);
    assert.deepStrictEqual(kept, { kid: first.kid, publicKey: first.publicKey, created: false, usable: false });
    assert.ok((await keys.getScopeKey({ ...scope, session: ann })).key, 'the member still opens the scope with their own key');

    const replaced = await keys.ensureUserKemKey(ann.userId, otherKey, { replaceUnopenable: true });
    assert.strictEqual(replaced.created, true);
    assert.notStrictEqual(replaced.kid, first.kid);
    keys.forgetKeys();
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: { userId: ann.userId, encryptionKey: otherKey } }), 423, 'scope_key_unavailable');
    // Another member's session gives the key back to the new pair.
    assert.deepStrictEqual(await keys.completePendingGrants(bob), { completed: 1, waiting: 0 });
    const viaBob = (await keys.getScopeKey({ ...scope, session: bob })).key;
    assert.ok((await keys.getScopeKey({ ...scope, session: { userId: ann.userId, encryptionKey: otherKey } })).key.equals(viaBob));
});

test('a member\'s private key follows their own key when that changes', async () => {
    const ann = member(fresh('ann'));
    await keys.ensureUserKemKey(ann.userId, ann.encryptionKey);
    const scope = { type: /** @type {const} */ ('a'), id: fresh('app') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId] });
    const before = (await keys.getScopeKey({ ...scope, session: ann })).key;

    const newDek = crypto.randomBytes(32);
    assert.strictEqual(await keys.rewrapUserKemKey({ userId: ann.userId, oldDek: ann.encryptionKey, newDek }), true);
    assert.strictEqual(await keys.rewrapUserKemKey({ userId: ann.userId, oldDek: ann.encryptionKey, newDek }), false, 'the old key no longer opens it');
    keys.forgetKeys();
    assert.ok((await keys.getScopeKey({ ...scope, session: { userId: ann.userId, encryptionKey: newDek } })).key.equals(before));
});

// ── Reaching a key ──────────────────────────────────────────────────────────

test('managed tier: escrow is always on, so a member and a caller without a session reach the same key', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    const made = await keys.createScope({ ...scope, orgId: 'org-managed', members: [ann.userId], escrow: false, creatorSession: ann });
    assert.deepStrictEqual(made, { kid: scopeKid('p', scope.id, 1), version: 1, created: true, escrow: true });
    assert.deepStrictEqual(await keys.createScope({ ...scope, orgId: 'org-managed', members: [ann.userId] }), { ...made, created: false });

    const mine = await keys.getScopeKey({ ...scope, session: ann, purpose: 'write' });
    assert.strictEqual(mine.via, 'grant');
    assert.strictEqual(mine.kid, made.kid);
    assert.strictEqual(mine.key.length, 32);
    keys.forgetKeys();
    const background = await keys.getScopeKey({ ...scope });
    assert.strictEqual(background.via, 'escrow');
    assert.ok(background.key.equals(mine.key));

    const row = await store.keyByKid(made.kid);
    assert.ok(row && row.escrowWrap && !row.escrowWrap.includes(mine.key.toString('base64url')), 'stored wrapped, never in the clear');
});

test('zero-knowledge tier: without escrow only a member\'s session opens the key', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('a'), id: fresh('app') };
    const made = await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId], creatorSession: ann });
    assert.strictEqual(made.escrow, false);

    const mine = await keys.getScopeKey({ ...scope, session: ann });
    assert.strictEqual(mine.via, 'grant');
    // The member's key is cached now. A caller without that session, or without the key in it, still gets nothing.
    await assert.rejects(() => keys.getScopeKey({ ...scope, purpose: 'write' }), (err) => {
        assert.ok(err instanceof ScopeKeyUnavailable);
        assert.strictEqual(/** @type {any} */ (err).status, 423);
        assert.strictEqual(/** @type {any} */ (err).code, 'scope_key_unavailable');
        assert.deepStrictEqual(/** @type {any} */ (err).details, { scope, kid: made.kid, purpose: 'write' });
        return true;
    });
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: { userId: 'someone-else', encryptionKey: crypto.randomBytes(32) } }), 423, 'scope_key_unavailable');
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: { userId: ann.userId, encryptionKey: null } }), 423, 'scope_key_unavailable');
    keys.forgetKeys();
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: { userId: ann.userId, encryptionKey: crypto.randomBytes(32) } }), 423, 'scope_key_unavailable');
    await rejectsWith(() => keys.resolveKid(made.kid), 423, 'scope_key_unavailable');
});

test('a scope nobody could open is not created, and a scope without a key is unavailable', async () => {
    const scope = { type: /** @type {const} */ ('a'), id: fresh('app') };
    await rejectsWith(() => keys.createScope({ ...scope, orgId: 'org-zk', members: [fresh('no-pair')] }), 409, 'scope_key_no_holder');
    assert.strictEqual(await store.activeKey(scope.type, scope.id), null);
    await rejectsWith(() => keys.getScopeKey({ ...scope }), 423, 'scope_key_unavailable');
    assert.strictEqual(await keys.resolveKid(scopeKid('a', scope.id, 1)), null);
    assert.strictEqual(await keys.resolveKid('sys:something'), null);
    await assert.rejects(() => keys.getScopeKey({ type: /** @type {any} */ ('u'), id: 'ann' }), TypeError);
});

test('an organisation\'s own content always has escrow, on every tier', async () => {
    const made = await keys.createScope({ type: 'o', id: 'org-zk', orgId: 'org-zk', escrow: false });
    assert.strictEqual(made.escrow, true);
    assert.strictEqual((await keys.getScopeKey({ type: 'o', id: 'org-zk' })).via, 'escrow');
    await rejectsWith(() => keys.setEscrow({ type: 'o', id: 'org-zk', enabled: false }), 409, 'scope_escrow_required');
});

test('every caller gets its own copy of a key: clearing one does not reach the next', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-managed', members: [ann.userId], creatorSession: ann });
    for (const session of [ann, null]) {
        const first = await keys.getScopeKey({ ...scope, session });
        const expected = Buffer.from(first.key);
        first.key.fill(0);
        const second = await keys.getScopeKey({ ...scope, session });
        assert.ok(second.key.equals(expected));
        second.key.fill(0);
        assert.ok(/** @type {Buffer} */ (await keys.resolveKid(first.kid, { session })).equals(expected));
    }
});

test('a value sealed under a scope key opens through the key id it names', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId], creatorSession: ann });
    const { key, kid } = await keys.getScopeKey({ ...scope, session: ann, purpose: 'write' });
    const place = { purpose: 'project.chat.message', bindings: ['org-zk', 'project_chat_messages', 'row-1', 'body'] };
    const value = seal({ key, kid, ...place, plaintext: 'hello team' });
    assert.strictEqual(await open({ resolveKey: (named) => keys.resolveKid(named, { session: ann }), ...place, value }), 'hello team');
    await rejectsWith(() => open({ resolveKey: (named) => keys.resolveKid(named), ...place, value }), 423, 'scope_key_unavailable');
});

// ── Members ─────────────────────────────────────────────────────────────────

test('a member without a key pair waits; their grant is fulfilled in the next session of someone who holds the key', async () => {
    const ann = member(fresh('ann'));
    const bob = member(fresh('bob'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId], creatorSession: ann });

    assert.strictEqual((await keys.addMember({ ...scope, userId: bob.userId, actorSession: ann })).status, 'pending');
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: bob }), 423, 'scope_key_unavailable');
    assert.deepStrictEqual(await keys.completePendingGrants(ann), { completed: 0, waiting: 1 }, 'still no key pair to wrap to');

    await keys.ensureUserKemKey(bob.userId, bob.encryptionKey);
    assert.deepStrictEqual(await keys.completePendingGrants(bob), { completed: 0, waiting: 0 }, 'the member cannot fulfil their own grant without escrow');
    assert.deepStrictEqual(await keys.completePendingGrants(ann), { completed: 1, waiting: 0 });
    const annKey = (await keys.getScopeKey({ ...scope, session: ann })).key;
    assert.ok((await keys.getScopeKey({ ...scope, session: bob })).key.equals(annKey));
    assert.deepStrictEqual(await keys.completePendingGrants(null), { completed: 0, waiting: 0 });
});

test('an actor who cannot open the key adds a member as pending; an actor who can, adds them at once', async () => {
    const ann = member(fresh('ann'));
    const bob = member(fresh('bob'));
    const cas = member(fresh('cas'));
    for (const m of [ann, bob, cas]) await keys.ensureUserKemKey(m.userId, m.encryptionKey);
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId] });

    const admin = member(fresh('admin'));
    assert.strictEqual((await keys.addMember({ ...scope, userId: bob.userId, actorSession: admin })).status, 'pending');
    assert.strictEqual((await keys.addMember({ ...scope, userId: cas.userId, actorSession: ann })).status, 'active');
    assert.strictEqual((await keys.addMember({ ...scope, userId: cas.userId, actorSession: admin })).status, 'active', 'adding a member twice keeps their grant');
    assert.ok((await keys.getScopeKey({ ...scope, session: cas })).key);
    assert.deepStrictEqual(await keys.completePendingGrants(cas), { completed: 1, waiting: 0 });
    assert.ok((await keys.getScopeKey({ ...scope, session: bob })).key);
    await rejectsWith(() => keys.addMember({ type: 'a', id: fresh('no-such-app'), userId: bob.userId }), 404, 'scope_not_found');
});

test('with escrow a member\'s own waiting grant is fulfilled at their next sign-in', async () => {
    const bob = member(fresh('bob'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-managed', members: [bob.userId] });
    assert.strictEqual((await store.grantOf(scopeKid('p', scope.id, 1), bob.userId))?.status, 'pending');
    assert.strictEqual((await keys.getScopeKey({ ...scope, session: bob })).via, 'escrow', 'until then escrow serves them');

    await keys.ensureUserKemKey(bob.userId, bob.encryptionKey);
    assert.deepStrictEqual(await keys.completePendingGrants(bob), { completed: 1, waiting: 0 });
    keys.forgetKeys();
    assert.strictEqual((await keys.getScopeKey({ ...scope, session: bob })).via, 'grant');
});

test('removing a member rotates: a new version the member never held, older content stays readable for the others', async () => {
    const ann = member(fresh('ann'));
    const bob = member(fresh('bob'));
    for (const m of [ann, bob]) await keys.ensureUserKemKey(m.userId, m.encryptionKey);
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId, bob.userId] });
    const v1 = await keys.getScopeKey({ ...scope, session: bob });
    const place = { purpose: 'project.comment', bindings: ['org-zk', 'project_comments', 'c1', 'body'] };
    const old = seal({ key: v1.key, kid: v1.kid, ...place, plaintext: 'written before' });

    const out = await keys.removeMember({ ...scope, userId: bob.userId });
    assert.deepStrictEqual(out, { removed: 1, rotated: true, kid: scopeKid('p', scope.id, 2) });
    const v2 = await keys.getScopeKey({ ...scope, session: ann });
    assert.strictEqual(v2.kid, out.kid);
    assert.ok(!v2.key.equals(v1.key), 'a new key');
    assert.strictEqual(await open({ resolveKey: (kid) => keys.resolveKid(kid, { session: ann }), ...place, value: old }), 'written before');

    await rejectsWith(() => keys.getScopeKey({ ...scope, session: bob }), 423, 'scope_key_unavailable');
    await rejectsWith(() => keys.resolveKid(v1.kid, { session: bob }), 423, 'scope_key_unavailable');
    assert.strictEqual((await store.keyByKid(v1.kid))?.status, 'retired');
    assert.deepStrictEqual(await keys.removeMember({ ...scope, userId: bob.userId }), { removed: 0, rotated: false, kid: out.kid }, 'removing a non-member changes nothing');
});

test('the last member who holds a key without escrow is not removed, unless the caller says the content goes too', async () => {
    const ann = member(fresh('ann'));
    await keys.ensureUserKemKey(ann.userId, ann.encryptionKey);
    const scope = { type: /** @type {const} */ ('a'), id: fresh('app') };
    const made = await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId, fresh('never-signed-in')] });

    await rejectsWith(() => keys.removeMember({ ...scope, userId: ann.userId }), 409, 'scope_key_no_holder');
    assert.strictEqual((await store.grantOf(made.kid, ann.userId))?.status, 'active', 'nothing was changed');
    assert.ok((await keys.getScopeKey({ ...scope, session: ann })).key);

    assert.deepStrictEqual(await keys.removeMember({ ...scope, userId: ann.userId, allowOrphan: true }), { removed: 1, rotated: false, kid: null });
    await rejectsWith(() => keys.getScopeKey({ ...scope, session: ann }), 423, 'scope_key_unavailable');
});

// ── Rotation and the escrow switch ──────────────────────────────────────────

test('rotate makes a new version for the same members and keeps the escrow of the old one', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('ud'), id: ann.userId };
    await keys.createScope({ ...scope, orgId: 'org-managed', members: [ann.userId], creatorSession: ann });
    const v1 = await keys.getScopeKey({ ...scope });

    assert.deepStrictEqual(await keys.rotate(scope), { kid: scopeKid('ud', ann.userId, 2), version: 2 });
    keys.forgetKeys();
    const v2 = await keys.getScopeKey({ ...scope });
    assert.strictEqual(v2.via, 'escrow');
    assert.ok(!v2.key.equals(v1.key));
    assert.ok((await keys.getScopeKey({ ...scope, session: ann })).key.equals(v2.key));
    assert.ok(/** @type {Buffer} */ (await keys.resolveKid(v1.kid)).equals(v1.key), 'the retired version still opens');
    assert.deepStrictEqual((await store.versionsOf('ud', ann.userId)).map((r) => r.status), ['retired', 'active']);
    await rejectsWith(() => keys.rotate({ type: 'a', id: fresh('no-such-app') }), 404, 'scope_not_found');
});

test('zero-knowledge tier: a member switches escrow on, and off again, and both are audited', async () => {
    const ann = member(fresh('ann'));
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-zk', members: [ann.userId], creatorSession: ann });
    const key = (await keys.getScopeKey({ ...scope, session: ann })).key;
    keys.forgetKeys();

    await rejectsWith(() => keys.setEscrow({ ...scope, enabled: true, actorSession: member(fresh('admin')) }), 423, 'scope_key_unavailable');
    assert.strictEqual(audited.length, 0);

    const on = await keys.setEscrow({ ...scope, enabled: true, actorSession: ann });
    assert.deepStrictEqual(on, { escrow: true, kid: scopeKid('p', scope.id, 1), changed: true });
    assert.deepStrictEqual(await keys.setEscrow({ ...scope, enabled: true, actorSession: ann }), { ...on, changed: false });
    const background = await keys.getScopeKey({ ...scope });
    assert.strictEqual(background.via, 'escrow');
    assert.ok(background.key.equals(key));
    assert.strictEqual((await store.keyByKid(on.kid))?.escrowEnabledBy, ann.userId);

    const off = await keys.setEscrow({ ...scope, enabled: false, actorSession: ann });
    assert.deepStrictEqual(off, { escrow: false, kid: scopeKid('p', scope.id, 2), changed: true });
    await rejectsWith(() => keys.getScopeKey({ ...scope }), 423, 'scope_key_unavailable');
    await rejectsWith(() => keys.resolveKid(on.kid), 423, 'scope_key_unavailable');
    assert.deepStrictEqual((await store.versionsOf('p', scope.id)).map((r) => r.escrowWrap), [null, null], 'no version keeps a wrap');
    assert.ok(!(await keys.getScopeKey({ ...scope, session: ann })).key.equals(key), 'switching off rotates');
    assert.ok(/** @type {Buffer} */ (await keys.resolveKid(on.kid, { session: ann })).equals(key), 'the member still reads what was written before');

    assert.deepStrictEqual(audited.map((e) => [e.action, e.scope.id, e.orgId, e.userId, e.kid]), [
        ['scope_escrow_enabled', scope.id, 'org-zk', ann.userId, on.kid],
        ['scope_escrow_disabled', scope.id, 'org-zk', ann.userId, off.kid],
    ]);
});

test('escrow cannot be switched off where it is not a choice, or when nobody else could hold the key', async () => {
    const scope = { type: /** @type {const} */ ('p'), id: fresh('project') };
    await keys.createScope({ ...scope, orgId: 'org-managed', members: [] });
    await rejectsWith(() => keys.setEscrow({ ...scope, enabled: false }), 409, 'scope_escrow_required');

    // Zero-knowledge, escrow on, and no member with a key pair: switching off would close the content for good.
    const lonely = { type: /** @type {const} */ ('a'), id: fresh('app') };
    const made = await keys.createScope({ ...lonely, orgId: 'org-zk', members: [fresh('no-pair')], escrow: true });
    await rejectsWith(() => keys.setEscrow({ ...lonely, enabled: false }), 409, 'scope_key_no_holder');
    assert.ok((await store.keyByKid(made.kid))?.escrowWrap, 'the wrap is still there');
    assert.ok((await keys.getScopeKey({ ...lonely })).key);
    await rejectsWith(() => keys.setEscrow({ type: 'a', id: fresh('no-such-app'), enabled: true }), 404, 'scope_not_found');
});

// ── A project that already had content ──────────────────────────────────────

test('the boot migration stores, for every project of an organisation with a root key, the key its content is sealed under', async () => {
    await orgEscrow.getOrgRootKey('org-managed');
    await orgEscrow.getOrgRootKey('org-zk');
    await pg.exec(`INSERT INTO projects (id, organization_id) VALUES ('proj-m1', 'org-managed'), ('proj-m2', 'org-managed'), ('proj-z1', 'org-zk'), ('proj-q1', 'org-quiet')`);

    assert.deepStrictEqual(await keys.migrateDerivedProjectKeys({ batch: 2 }), { stored: 3, failed: 0 });
    assert.deepStrictEqual(await keys.migrateDerivedProjectKeys(), { stored: 0, failed: 0 }, 'a second run adds nothing');

    for (const [projectId, orgId] of [['proj-m1', 'org-managed'], ['proj-m2', 'org-managed'], ['proj-z1', 'org-zk']]) {
        const derived = await projectEscrow.getDerivedProjectKey(projectId, orgId);
        const stored = await keys.getScopeKey({ type: 'p', id: projectId });
        assert.strictEqual(stored.kid, `p:${projectId}:1`);
        assert.strictEqual(stored.via, 'escrow', 'the server keeps access, on the zero-knowledge tier too');
        assert.ok(stored.key.equals(derived), `${projectId}: the stored key is the derived key`);
        const row = await store.keyByKid(stored.kid);
        assert.strictEqual(row?.orgId, orgId);
        assert.strictEqual(row?.escrowEnabledBy, DERIVED_KEY_MARK);
    }
    assert.strictEqual(await store.activeKey('p', 'proj-q1'), null, 'an organisation without a root key has sealed nothing yet');
    const untouched = await pg.query(`SELECT "org_root_key" FROM organizations WHERE id = 'org-quiet'`);
    assert.strictEqual(/** @type {any} */ (untouched.rows[0]).org_root_key, null, 'and the migration mints no root key for it');
});

test('a project without a stored key gets it on first use, from its own organisation, whoever asks', async () => {
    await pg.exec(`INSERT INTO projects (id, organization_id) VALUES ('proj-lazy', 'org-quiet'), ('proj-kid', 'org-zk')`);
    const first = await keys.getScopeKey({ type: 'p', id: 'proj-lazy', orgId: 'org-managed' });
    assert.strictEqual(first.kid, 'p:proj-lazy:1');
    assert.ok(first.key.equals(await projectEscrow.getDerivedProjectKey('proj-lazy', 'org-quiet')));
    assert.ok(!first.key.equals(projectEscrow.deriveProjectKey(await orgEscrow.getOrgRootKey('org-managed'), 'org-managed', 'proj-lazy')));
    assert.strictEqual((await store.keyByKid(first.kid))?.orgId, 'org-quiet');

    // The same through the key id a value without one implies.
    const viaKid = await keys.resolveKid('p:proj-kid:1');
    assert.ok(viaKid && viaKid.equals(await projectEscrow.getDerivedProjectKey('proj-kid', 'org-zk')));

    await rejectsWith(() => keys.getScopeKey({ type: 'p', id: 'no-such-project' }), 423, 'scope_key_unavailable');
    assert.strictEqual(await keys.resolveKid('p:no-such-project:1'), null);
    assert.strictEqual(await keys.ensureProjectScopeKey('no-such-project'), null);
});

test('a project whose organisation key cannot be read is counted and the others still get their key', async () => {
    await keys.migrateDerivedProjectKeys(); // settle what the tests above left behind
    await pg.exec(`
        INSERT INTO organizations (id, "org_root_key") VALUES ('org-broken', '{"iv":"00","authTag":"00","data":"00"}');
        INSERT INTO projects (id, organization_id) VALUES ('proj-b1', 'org-broken'), ('proj-b2', 'org-broken'), ('proj-m3', 'org-managed');
    `);
    assert.deepStrictEqual(await keys.migrateDerivedProjectKeys(), { stored: 1, failed: 2 });
    assert.ok(await store.activeKey('p', 'proj-m3'));
    assert.strictEqual(await store.activeKey('p', 'proj-b1'), null);

    const { up } = require('../migrations/project-scope-keys-2026-12');
    await assert.rejects(() => up({ scopeKeys: keys }), /2 project key\(s\) could not be stored/);
    await pg.exec(`DELETE FROM projects WHERE organization_id = 'org-broken'`);
    assert.deepStrictEqual(await up({ scopeKeys: keys }), { stored: 0, failed: 0 });
});
