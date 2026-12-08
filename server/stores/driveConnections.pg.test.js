/**
 * drive_connections on a real Postgres (PGlite): a row is found only for its owner in its organisation, one row per
 * folder, both caps hold inside the INSERT, the organisation-wide removals (kill switch, removed location) touch
 * only that organisation and provider, and the label and Nextcloud path are sealed at rest under the owner's
 * encryption tier (managed: readable without a session; zero knowledge without the session key: locked).
 *
 * Run: cd server && node --test stores/driveConnections.pg.test.js
 */

'use strict';

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const content = require('./lib/documentCrypto');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { makeDriveConnectionStore } = require('./driveConnections.mts');
const { DRIVE_CONNECTIONS_DDL } = require('./ddl/drive-connections-2026-12.js');

const { pg, db } = pgliteDb();
const store = makeDriveConnectionStore(db, { crypto: content });
const ROOT = crypto.randomBytes(32);
const original = { ...content.keySources };
// The organisation's tier, per test; plain text unless a test switches encryption on.
const tier = (policy) => { content.keySources.policy = async () => policy; content.keySources.userKey = async () => ROOT; };
tier({ enabled: false, tier: 'none' });
afterEach(() => { Object.assign(content.keySources, original); tier({ enabled: false, tier: 'none' }); });
const NO_CAPS = { maxPerUser: 0, maxPerOrg: 0 };

let n = 0;
function row(over = {}) {
    n += 1;
    return {
        id: `dc_${n}`, organizationId: 'org_a', userId: 'ann', provider: 'nextcloud', kind: 'own', locationId: null,
        target: { path: `/Folder ${n}`, fileId: String(n) }, label: `Folder ${n}`, access: 'read', ncInstanceId: 'nc1',
        ...over,
    };
}

before(async () => { for (const sql of DRIVE_CONNECTIONS_DDL) await pg.exec(sql); });
after(async () => { await pg.close(); });

test('the schema can be created again without changes', async () => {
    for (const sql of DRIVE_CONNECTIONS_DDL) await pg.exec(sql);
});

test('a connection is found, listed, changed and removed only by its owner in its organisation', async () => {
    const r = row();
    const { created } = await store.create(r, NO_CAPS);
    assert.equal(created.id, r.id);
    assert.deepEqual(created.target, { path: r.target.path, fileId: r.target.fileId });
    assert.equal(await store.getForUser(r.id, 'ben', 'org_a'), null, 'another person');
    assert.equal(await store.getForUser(r.id, 'ann', 'org_b'), null, 'another organisation');
    assert.deepEqual((await store.listForUser('ann', 'org_a')).map((c) => c.id), [r.id]);
    assert.deepEqual(await store.listForUser('ann', 'org_b'), []);
    assert.equal(await store.update(r.id, 'ben', 'org_a', { label: 'x' }), null);
    const renamed = await store.update(r.id, 'ann', 'org_a', { label: 'Clients', access: 'read_write' });
    assert.equal(renamed.label, 'Clients');
    assert.equal(renamed.access, 'read_write');
    assert.equal(await store.remove(r.id, 'ben', 'org_a'), null);
    assert.equal((await store.remove(r.id, 'ann', 'org_a')).id, r.id);
    assert.equal(await store.getForUser(r.id, 'ann', 'org_a'), null);
});

test('one row per folder: connecting the same folder again answers the existing row', async () => {
    const r = row({ target: { path: '/Same' } });
    await store.create(r, NO_CAPS);
    const again = await store.create({ ...row(), target: { path: '/Same' } }, NO_CAPS);
    assert.equal(again.duplicate.id, r.id);
    await store.remove(r.id, 'ann', 'org_a');
});

test('one row per folder per organisation: the same person connects the same folder in a second organisation', async () => {
    // A person in two organisations (or moved to another one) connects the folder they had in the first again:
    // a row of its own there, not a refusal under a cap the second organisation is nowhere near.
    const first = row({ target: { path: '/Shared/Projects' } });
    await store.create(first, NO_CAPS);
    const second = row({ organizationId: 'org_b', target: { path: '/Shared/Projects' } });
    const { created } = await store.create(second, { maxPerUser: 5, maxPerOrg: 5 });
    assert.equal(created?.id, second.id);
    assert.equal((await store.create(row({ organizationId: 'org_b', target: { path: '/Shared/Projects' } }), NO_CAPS)).duplicate.id, second.id,
        'within one organisation it is still one row per folder');
    assert.deepEqual((await store.listForUser('ann', 'org_a')).map((c) => c.id), [first.id], 'the first organisation keeps its own row');
    await store.remove(first.id, 'ann', 'org_a');
    await store.remove(second.id, 'ann', 'org_b');
});

test('a database made with the earlier one-row-per-person index loses it when the schema runs again', async () => {
    await pg.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_drive_connections_target ON drive_connections (user_id, provider, target_key)');
    for (const sql of DRIVE_CONNECTIONS_DDL) await pg.exec(sql);
    const { rows } = await pg.query("SELECT indexname FROM pg_indexes WHERE tablename = 'drive_connections' AND indexname LIKE 'uq_%' ORDER BY indexname");
    assert.deepEqual(rows.map((r) => r.indexname), ['uq_drive_connections_org_target']);
});

test('the per-person and per-organisation caps hold; 0 means no cap', async () => {
    const caps = { maxPerUser: 2, maxPerOrg: 3 };
    assert.ok((await store.create(row({ userId: 'cas' }), caps)).created);
    assert.ok((await store.create(row({ userId: 'cas' }), caps)).created);
    assert.deepEqual(await store.create(row({ userId: 'cas' }), caps), { refused: 'user_cap' });
    assert.ok((await store.create(row({ userId: 'dan' }), caps)).created);
    assert.deepEqual(await store.create(row({ userId: 'eve' }), caps), { refused: 'org_cap' });
    assert.ok((await store.create(row({ userId: 'eve' }), NO_CAPS)).created);
    await pg.query('DELETE FROM drive_connections');
});

test('kill switch and removed locations touch only that organisation and provider; counts are per location, per person', async () => {
    await store.create(row({ provider: 'onedrive', target: { driveId: 'd', itemId: 'i1' } }), NO_CAPS);
    await store.create(row({ kind: 'location', locationId: 'loc1' }), NO_CAPS);
    await store.create(row({ kind: 'location', locationId: 'loc1', userId: 'ben' }), NO_CAPS);
    await store.create(row({ kind: 'location', locationId: 'loc2' }), NO_CAPS);
    await store.create(row({ organizationId: 'org_b', kind: 'location', locationId: 'loc1' }), NO_CAPS);
    assert.deepEqual(await store.countByLocation('org_a', 'nextcloud'), { loc1: 2, loc2: 1 });
    assert.equal(await store.countForUser('org_a', 'ann'), 3);
    assert.equal(await store.removeForLocations('org_a', 'nextcloud', ['loc1']), 2);
    assert.deepEqual(await store.countByLocation('org_b', 'nextcloud'), { loc1: 1 }, 'the other organisation keeps its row');
    assert.equal(await store.removeForOrgProvider('org_a', 'nextcloud'), 1);
    assert.equal((await store.listForUser('ann', 'org_a')).length, 1, 'the OneDrive row stays');
    assert.equal(await store.removeForLocations('org_a', 'nextcloud', []), 0);
});

test('managed tier: no readable label or path at rest, the lookup key is a keyed hash, the owner reads both back', async () => {
    tier({ enabled: true, tier: 'managed' });
    const r = row({ label: 'Client Jansen', target: { path: '/Clients/Jansen BV', fileId: '77' } });
    const { created } = await store.create(r, NO_CAPS);
    assert.equal(created.label, 'Client Jansen');
    assert.equal(created.target.path, '/Clients/Jansen BV');
    assert.equal(created.locked, false);
    const { rows: [raw] } = await pg.query('SELECT * FROM drive_connections WHERE id = $1', [r.id]);
    const stored = JSON.stringify(raw);
    for (const secret of ['Jansen', 'Clients', 'Client']) assert.ok(!stored.includes(secret), `${secret} at rest`);
    assert.ok(raw.target_key.startsWith('h:'));
    assert.deepEqual(raw.target, { fileId: '77' });
    const again = await store.create(row({ label: 'x', target: { path: '/Clients/Jansen BV' } }), NO_CAPS);
    assert.equal(again.duplicate.id, r.id, 'the keyed hash still finds the same folder');
    const renamed = await store.update(r.id, 'ann', 'org_a', { label: 'Jansen 2027' });
    assert.equal(renamed.label, 'Jansen 2027');
    const { rows: [after] } = await pg.query('SELECT label FROM drive_connections WHERE id = $1', [r.id]);
    assert.ok(!after.label.includes('Jansen'));
    await pg.query('DELETE FROM drive_connections');
});

test('an envelope opens only as the field of its own row: copied to another row it reads as locked', async () => {
    tier({ enabled: true, tier: 'managed' });
    const a = row({ label: 'Secret A' });
    const b = row({ userId: 'ben', organizationId: 'org_b', label: 'B', target: { path: '/B' } });
    await store.create(a, NO_CAPS);
    await store.create(b, NO_CAPS);
    await pg.query('UPDATE drive_connections SET label = (SELECT label FROM drive_connections WHERE id = $1) WHERE id = $2', [a.id, b.id]);
    const stolen = await store.getForUser(b.id, 'ben', 'org_b');
    assert.equal(stolen.locked, true);
    assert.equal(stolen.label, null);
    await pg.query('DELETE FROM drive_connections');
});

test('zero knowledge without the owner\'s session key: the row lists as locked, with no label and no path', async () => {
    tier({ enabled: true, tier: 'zk' });
    const r = row({ label: 'Locked away', target: { path: '/Private' } });
    const req = { session: { user: { id: 'ann' }, encryptionKey: ROOT.toString('base64') } };
    await new Promise((resolve, reject) => content.withDocumentEncryptionSession(req, null, () => {
        store.create(r, NO_CAPS).then((res) => { assert.equal(res.created.label, 'Locked away'); resolve(); }, reject);
    }));
    const [listed] = await store.listForUser('ann', 'org_a');
    assert.equal(listed.locked, true);
    assert.equal(listed.label, null);
    assert.equal(listed.target.path, undefined);
    await new Promise((resolve, reject) => content.withDocumentEncryptionSession(req, null, () => {
        store.listForUser('ann', 'org_a').then(([open]) => { assert.equal(open.label, 'Locked away'); assert.equal(open.target.path, '/Private'); resolve(); }, reject);
    }));
    assert.equal((await store.remove(r.id, 'ann', 'org_a')).locked, true, 'a locked row can still be removed');
});
