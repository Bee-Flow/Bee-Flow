// @typecheck
/**
 * The background jobs that ask security/automationsGate.mts before they touch a person's or an app's data, on a real
 * Postgres (PGlite) with the real encryption policy and scope keys. One account and one app on zero-knowledge, made
 * after the transition started, so their keys start without escrow ("allow automations" off):
 *
 *   cowork      a Cowork item's start (core/cowork/coworkRunner.js)
 *   kb          a scheduled pass over a personal knowledge base (core/kb/sources/index.js syncSource)
 *   webhook     an inbound automation webhook (usecases/automation/webhookReceive.mts, as routes/automation/events.js wires it)
 *   mcp         a tool call with an MCP token (routes/mcpServer.js)
 *   mcp-studio  an App Studio tool call on an app with an MCP token (routes/mcpStudio.js)
 *
 * Each refuses with "Automations are off" before it reads or writes anything, and goes on once the owner allows
 * automations.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test security/automationsGate.jobs.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'automations-gate-jobs-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../stores/userStore');
const { invalidatePolicyCache } = require('../stores/encryptionPolicy');
const { invalidateOrgKeyCache } = require('../auth/orgEscrow');
const { scopeKeys } = require('./scopeKeys.mts');
const { runWithScopeSession, runWithoutScopeSession } = require('./scopeSession.mts');
const { ownerAutomationsOff } = require('./automationsGate.mts');

const keys = scopeKeys();
const zoe = { user: { id: 'zoe' }, encryptionKey: crypto.randomBytes(32) };
const zoeKeys = { userId: 'zoe', encryptionKey: zoe.encryptionKey };

/** A run that never gets this far. */
const never = async () => { throw new Error('the job went on'); };

/** Each job, asked as background work: its refusal text, or null when it went on. @type {Record<string, () => Promise<string | null>>} */
const JOBS = {
    cowork: async () => require('../core/cowork/coworkRunner').ownerScopeRefusal({ id: 'cw-1', userId: 'zoe' }, false),
    kb: async () => {
        const { syncSource } = require('../core/kb/sources');
        const kb = { id: 'kb-1', tenant_id: 'zoe', organization_id: null };
        const out = await syncSource({ id: 'src-1', kind: 'upload', knowledgeBaseId: 'kb-1', config: {} }, {
            adapter: { enumerate: async () => [], fetch: never },
            deps: { kbStore: { getKB: async () => kb, listDocuments: async () => [] }, kbSourcesStore: { isCancelRequested: async () => false } },
        });
        return out.skipped === 'scope_automations_off' ? 'off' : null;
    },
    webhook: async () => {
        const { startSignedDelivery } = require('../usecases/automation/webhookReceive.mts');
        const answer = await startSignedDelivery({ id: 'wh-1', automationId: 'auto-1', secret: 's' }, {
            slug: 'wh-1', signature: '', nonce: 'n-' + crypto.randomUUID(), timestamp: null, rawBody: '{}', body: {}, headers: {},
        }, /** @type {any} */ ({
            store: {
                checkAndStoreNonce: async () => true,
                touchWebhook: async () => {},
                getAutomation: async () => ({ id: 'auto-1', userId: 'zoe', isActive: true, isDraft: false }),
            },
            liveHasTrigger: () => true,
            execute: async () => {},
            automationsOff: (/** @type {any} */ a) => ownerAutomationsOff({ userId: a.userId, projectId: a.projectId ?? null }),
            logDelivery: async () => {},
            rejectLogPerMinute: () => 0,
            log: { error() {}, warn() {} },
        }));
        return answer.status === 423 ? String(answer.body.error) : null;
    },
    mcp: async () => {
        const { handleRpc } = require('../routes/mcpServer');
        const out = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nothing_here', arguments: {} } }, 'zoe',
            { toolsForUser: async () => ({ tools: [], session: null }) });
        const text = out.result.content[0].text;
        return /Automations are off/.test(text) ? text : null;
    },
    'mcp-studio': async () => {
        const { handleRpc } = require('../routes/mcpStudio');
        const out = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'app_get_draft', arguments: { appId: 'app-zk' } } }, 'zoe',
            null, { entitled: async () => true });
        const text = out.result.content[0].text;
        return /Automations are off/.test(text) ? text : null;
    },
};

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-zk', name: 'org-zk' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'zoe', username: 'zoe', email: 'zoe@jobs.test', passwordHash: 'x', role: 'user', organizationId: 'org-zk', groups: [] });
    await pg.query(`UPDATE users SET "createdAt" = NOW() + INTERVAL '1 day' WHERE id = 'zoe'`);
    await pg.query(`INSERT INTO config (key, value) VALUES ('crypto_transition_started_at', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [new Date(Date.now() - 86_400_000).toISOString()]);
    await require('./cryptoTransition.mts').start();
    await pg.exec(`CREATE TABLE IF NOT EXISTS studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '1 day');
        INSERT INTO studio_apps (id, user_id, organization_id) VALUES ('app-zk', 'zoe', 'org-zk') ON CONFLICT DO NOTHING;`);
    await require('../stores/scopeKeyStore.mts').initDB();
    await setTier('org-zk', 'zk');
    // Zoe signs in once: her own data scope and her app are made, held by her alone.
    const { ensureUserDataScope, ensureAppScope } = require('./scopeMembership.mts');
    await runWithScopeSession(zoe, async () => { await ensureUserDataScope('zoe'); await ensureAppScope('app-zk'); });
}, { timeout: 120_000 });
after(async () => { await require('./cryptoTransition.mts').stop(); await close(); });
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

for (const [name, job] of Object.entries(JOBS)) {
    test(`${name}: refused while automations are off for the owner's data`, async () => {
        const refusal = await runWithoutScopeSession(job);
        assert.ok(refusal, `${name} went on without escrow`);
    });
}

test('once the owner allows automations, every job goes on', async () => {
    await keys.setEscrow({ type: 'ud', id: 'zoe', enabled: true, actorSession: zoeKeys });
    await keys.setEscrow({ type: 'a', id: 'app-zk', enabled: true, actorSession: zoeKeys });
    for (const [name, job] of Object.entries(JOBS)) {
        keys.forgetKeys();
        assert.strictEqual(await runWithoutScopeSession(job), null, `${name} is still refused`);
    }
});
