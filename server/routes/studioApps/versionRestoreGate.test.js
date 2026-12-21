/**
 * Restoring a published snapshot (POST /:id/versions/:versionId/restore): the
 * snapshot goes back verbatim and the answer carries what the definition gate
 * found; only a snapshot written by a newer install is refused (409), and then
 * nothing is written.
 *
 * Run: cd server && node --test routes/studioApps/versionRestoreGate.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'validation-test-session-secret-000000';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');
const { emptyDefinition, SCHEMA_VERSION_CURRENT } = require('../../appStudio/componentSpecs');

const APP_ID = '5b0a7c1e-0000-4000-8000-000000000002';
const VERSION_ID = '5b0a7c1e-0000-4000-8000-0000000000aa';
const URL = `/api/studio-apps/${APP_ID}/versions/${VERSION_ID}/restore`;

let snapshot = emptyDefinition('Snapshot');
/** Statements that change an app or its snapshots (the stores' own schema bookkeeping is not what is asked here). */
const isAppWrite = (sql) => {
    const s = sql.trimStart().toUpperCase();
    // The store's start sorts old snapshots into their lane (stores/studioApp/goLiveSchema.mts): bookkeeping.
    if (s.includes("SET LANE = 'PUBLISHED' WHERE SUMMARY")) return false;
    // ...and stamps the newest of them with the live version number.
    if (s.startsWith('UPDATE STUDIO_APP_VERSIONS V SET PUBLISHED_VERSION = A.PUBLISHED_VERSION')) return false;
    // ...and keeps one test copy per app before its unique index (stores/studioApp/testFixtures.mts TWIN_UNIQUE_DDL).
    if (s.startsWith('DELETE FROM STUDIO_APPS D') && s.includes('D.TWIN_OF IS NOT NULL')) return false;
    return (s.startsWith('INSERT') || s.startsWith('UPDATE') || s.startsWith('DELETE')) && s.includes('STUDIO_APP');
};

const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => require('../studioApps'), {
    gates: { resolveUserOrgIds: async () => new Set(['org1']) },
    answer: (sql) => {
        const s = sql.trimStart().toUpperCase();
        if (s.startsWith('SELECT') && sql.includes('FROM studio_app_versions')) {
            return { rows: [{ id: VERSION_ID, app_id: APP_ID, user_id: h.USER.id, version: 1, definition: snapshot }] };
        }
        if (s.startsWith('SELECT') && sql.includes('FROM studio_apps')) {
            return { rows: [{ id: APP_ID, user_id: h.USER.id, organization_id: 'org1', project_id: null, name: 'App', definition: emptyDefinition('Now'), definition_version: 4 }] };
        }
        if (s.startsWith('UPDATE STUDIO_APPS')) {
            return { rows: [{ id: APP_ID, user_id: h.USER.id, organization_id: 'org1', name: 'App', definition: snapshot, definition_version: 5 }] };
        }
        return undefined;
    },
});
const writes = () => db.calls.filter((c) => isAppWrite(c.sql));
/** The write that puts a definition back over the app's draft. */
const appUpdates = () => writes().filter((c) => c.sql.trimStart().toUpperCase().startsWith('UPDATE STUDIO_APPS'));

test('a snapshot written by a newer install is refused with 409 schema_newer and nothing is written', async () => {
    snapshot = { ...emptyDefinition('Later'), schemaVersion: SCHEMA_VERSION_CURRENT + 1 };
    const res = await api.call('POST', URL, { body: {} });
    assert.strictEqual(res.status, 409, JSON.stringify(res.body));
    assert.strictEqual(res.body.code, 'schema_newer');
    assert.match(res.body.error, /newer version/);
    assert.deepStrictEqual(writes(), []);
});

test('a snapshot with validator errors is restored verbatim and the findings come back', async () => {
    snapshot = { schemaVersion: 2, actions: {} };
    const res = await api.call('POST', URL, { body: {} });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.version, 5);
    assert.ok(res.body.findings.errors.some((e) => e.code === 'screens.missing'), JSON.stringify(res.body.findings));
    assert.ok(Array.isArray(res.body.findings.warnings) && Array.isArray(res.body.findings.repairs));
    const [update] = appUpdates();
    assert.ok(update, 'the restore wrote');
    assert.strictEqual(update.params[0], JSON.stringify(snapshot), 'the snapshot bytes, not a canonicalized copy');
});

test('a snapshot with uploaded files and triggers goes back verbatim: the files stay the app\'s own, and nothing is armed', async () => {
    snapshot = {
        ...emptyDefinition('Snapshot'), schemaVersion: 3,
        design: { logoUrl: 'asset:0b6f2c1e-4a8d-4e1f-9c3b-1d2e3f4a5b6c' },
        actions: { act_in: { steps: [] } },
        triggers: [{ id: 'hook', kind: 'webhook', actionId: 'act_in', auth: 'hmac' }],
    };
    const res = await api.call('POST', URL, { body: {} });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const all = writes();
    // The draft as it was, the restore itself, and the history's new entry: nothing else.
    assert.strictEqual(all.length, 3, all.map((w) => w.sql).join('\n'));
    const [before, update, restored] = all;
    // Told apart by what they write: the history's summary lines, and the definition.
    assert.strictEqual(before.params[4], `Before restoring ${VERSION_ID}`);
    assert.strictEqual(update.params[0], JSON.stringify(snapshot));
    assert.deepStrictEqual([restored.params[3], restored.params[4]], [JSON.stringify(snapshot), `Restored from ${VERSION_ID}`]);
    assert.ok(!all.some((w) => /TRIGGER|WEBHOOK|ATTACHMENT/i.test(w.sql)), 'no trigger, webhook or file row is written by a restore');
});

test('a late restore cannot overwrite a draft saved by another editor', async () => {
    snapshot = emptyDefinition('Previous version');
    const res = await api.call('POST', URL, { body: { expectedVersion: 3 } });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'definition_changed');
    assert.deepEqual(writes(), []);
});

test('an invalid revision never degrades into restoration without a revision check', async () => {
    const res = await api.call('POST', URL, { body: { expectedVersion: '4' } });
    assert.equal(res.status, 400);
    assert.deepEqual(writes(), []);
});

test('a clean snapshot restores with empty findings', async () => {
    snapshot = emptyDefinition('Snapshot');
    const res = await api.call('POST', URL, { body: { expectedVersion: 4 } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.findings.errors, []);
});
