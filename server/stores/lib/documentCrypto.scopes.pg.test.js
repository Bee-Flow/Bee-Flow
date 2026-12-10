// @typecheck
/**
 * Which key seals a document and a knowledge-base original (stores/lib/documentCrypto.js, core/kb/originals.mts), on
 * a real Postgres (PGlite) with the real user store, encryption policy, organisation keys and project scope keys:
 *
 *   - a project's document is sealed under the project's stored key (its value names the key version), so every
 *     member opens it through their own grant, and a job without a session through the project's escrow;
 *   - a value sealed under the organisation's key before projects had their own stays readable;
 *   - a project document shared with the organisation goes under the organisation's key (it reaches past the members);
 *   - the original of a personal knowledge base is sealed under its owner's own key, an organisation's under the
 *     organisation's.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/lib/documentCrypto.scopes.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'document-scope-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const content = require('./documentCrypto');
const { openBuffer } = require('./notebookFileCrypto');
const { invalidatePolicyCache } = require('../encryptionPolicy');
const { invalidateOrgKeyCache } = require('../../auth/orgEscrow');
const { scopeKeys } = require('../../security/scopeKeys.mts');
const { runWithoutScopeSession } = require('../../security/scopeSession.mts');
const { sealOriginal } = require('../../core/kb/originals.mts');

const keys = scopeKeys();
const projectDoc = { type: 'document', id: 'doc-p', userId: 'olga', organizationId: 'org-a', projectId: 'proj-d' };

/** @param {any} value */
const contextOf = (value) => content.envelopeOf(value)?.documentContext;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-a', name: 'org-a' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'olga', username: 'olga', email: 'olga@docs.test', passwordHash: 'x', role: 'user', organizationId: 'org-a', groups: [] });
    await pg.exec(`CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW());
        INSERT INTO projects (id, owner_id, organization_id) VALUES ('proj-d', 'olga', 'org-a') ON CONFLICT DO NOTHING`);
    await require('../scopeKeyStore.mts').initDB();
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-a'`);
}, { timeout: 120_000 });
after(close);
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

test("a project's document is sealed under the project's key, and opens without a session through its escrow", async () => {
    const stored = await content.sealFields({ body_html: '<p>plan</p>' }, projectDoc, { body_html: false });
    assert.deepStrictEqual({ scope: contextOf(stored.body_html)?.scope, projectId: contextOf(stored.body_html)?.projectId }, { scope: 'project', projectId: 'proj-d' });
    assert.match(String(stored.body_html), /"kid":"p:proj-d:1"/, 'the value names the project key version');
    const opened = await runWithoutScopeSession(() => content.openRow({ id: 'doc-p', ...stored }));
    assert.strictEqual(opened.body_html, '<p>plan</p>');
});

test("a value sealed under the organisation's key before stays readable; sharing with the organisation keeps that key", async () => {
    const orgContext = { scope: 'organisation', tier: 'managed', orgId: 'org-a', userId: 'olga' };
    const old = await content.seal('<p>old</p>', projectDoc, 'body_html', { context: orgContext });
    assert.strictEqual(await content.open(old, 'document', 'doc-p', 'body_html'), '<p>old</p>');

    const wide = await content.writeContext({ ...projectDoc, sharingAudience: 'organisation' }, true);
    assert.strictEqual(wide?.scope, 'organisation');
});

test("a personal knowledge base keeps its originals under its owner's key; an organisation's under the organisation's", async () => {
    const bytes = Buffer.from('%PDF-1.7 the contract');
    const personal = await sealOriginal({ id: 'kb-p', tenant_id: 'olga', organization_id: null }, 'orgs/olga/kb/kb-p/d1/h', bytes);
    assert.ok(!personal.includes('the contract'), 'not stored in the clear');
    assert.deepStrictEqual({ scope: contextOf(personal.toString('utf8'))?.scope, orgId: contextOf(personal.toString('utf8'))?.orgId }, { scope: 'user', orgId: 'org-a' });
    assert.ok((await openBuffer('orgs/olga/kb/kb-p/d1/h', personal)).equals(bytes));

    const shared = await sealOriginal({ id: 'kb-o', tenant_id: 'org-a', organization_id: 'org-a' }, 'orgs/org-a/kb/kb-o/d1/h', bytes);
    assert.strictEqual(contextOf(shared.toString('utf8'))?.scope, 'organisation');
    assert.ok((await openBuffer('orgs/org-a/kb/kb-o/d1/h', shared)).equals(bytes));
});
