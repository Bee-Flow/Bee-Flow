// @typecheck
/**
 * The members a project or an app already had get its key (migrations/scope-member-grants-2026-12.js), on a real
 * Postgres (PGlite) with the real user store, scope keys and organisation root keys.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test migrations/scope-member-grants-2026-12.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'scope-member-grants-test-master-key-0123456789abcdef';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../stores/userStore');
const { scopeKeys } = require('../security/scopeKeys.mts');
const { scopeKeyStore } = require('../stores/scopeKeyStore.mts');
const { up } = require('./scope-member-grants-2026-12');

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-a', name: 'org-a' }, { autoGrantTrial: false });
    await userStore.createGroup({ id: 'grp-a', organizationId: 'org-a', name: 'Team A' });
    for (const [id, groups] of [['owner', []], ['shared', []], ['grouped', ['grp-a']], ['member', []]]) {
        await userStore.createUser({ id, username: id, email: `${id}@grants.test`, passwordHash: 'x', role: 'user', organizationId: 'org-a', groups });
    }
    await pg.exec(`
        CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS project_shares (id TEXT PRIMARY KEY, project_id TEXT, shared_with_type TEXT, shared_with_id TEXT);
        CREATE TABLE IF NOT EXISTS studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS studio_app_members (app_id TEXT, user_id TEXT);
        INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-old', 'owner', 'org-a');
        INSERT INTO project_shares VALUES ('s1', 'p-old', 'user', 'shared'), ('s2', 'p-old', 'group', 'grp-a');
        INSERT INTO studio_apps (id, user_id, organization_id) VALUES ('a-old', 'owner', 'org-a');
        INSERT INTO studio_app_members VALUES ('a-old', 'member');
    `);
    await require('../stores/scopeKeyStore.mts').initDB();
    // Only some have a key pair yet.
    await scopeKeys().ensureUserKemKey('shared', crypto.randomBytes(32));
}, { timeout: 120_000 });
after(close);

test('every member of an existing project and app gets a grant: active with a key pair, pending without; a rerun adds nothing', async () => {
    const out = await up();
    assert.deepStrictEqual(
        { p: out.projects.scopes, pAdded: out.projects.added, pPending: out.projects.pending, a: out.apps.scopes, aPending: out.apps.pending },
        { p: 1, pAdded: 1, pPending: 2, a: 1, aPending: 2 },
    );
    const store = scopeKeyStore();
    const byUser = async (/** @type {string} */ type, /** @type {string} */ id) => {
        const row = await store.activeKey(type, id);
        return Object.fromEntries((await store.grantsOf(/** @type {any} */ (row).kid)).map((g) => [g.userId, g.status]));
    };
    assert.deepStrictEqual(await byUser('p', 'p-old'), { owner: 'pending', shared: 'active', grouped: 'pending' });
    assert.deepStrictEqual(await byUser('a', 'a-old'), { owner: 'pending', member: 'pending' });

    const again = await up();
    assert.strictEqual(again.projects.added + again.projects.pending + again.apps.added + again.apps.pending, 4,
        'only the waiting grants are tried again; nothing new is added');
});
