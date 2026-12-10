// @typecheck
/**
 * Sensitive columns end to end, on a real Postgres (PGlite) with the real encryption policy and scope keys: the query
 * compiler (core/dataEngine/sensitiveFields.mts), the engine wrapper (stores/lib/sensitiveEngine.mts) and the
 * conversion (stores/sensitiveColumnConversion.mts), over a personal datatable of a member of a managed organisation
 * and one of a member of a zero-knowledge organisation who never allowed automations.
 *
 *   - a written value is never stored in clear: the column holds an envelope, its sibling a blind index;
 *   - reading opens it; an exact filter finds it (any case); sorting, a range and a text search are refused;
 *   - switching on with rows already there: before the conversion a filter still finds them, after it they are sealed;
 *     switching off brings them back in clear and clears the index;
 *   - a 3am automation (no session) reads the managed member's table, and gets the clear refusal on zero-knowledge.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/sensitiveColumns.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'sensitive-columns-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('./userStore');
const { invalidatePolicyCache } = require('./encryptionPolicy');
const { invalidateOrgKeyCache } = require('../auth/orgEscrow');
const { scopeKeys } = require('../security/scopeKeys.mts');
const { runWithScopeSession, runWithoutScopeSession } = require('../security/scopeSession.mts');
const { pgDatatableEngine } = require('../testUtils/pgDatatableEngine.testkit');
const { withSensitiveValues, datatableScopeOf } = require('./lib/sensitiveEngine.mts');
const conversion = require('./sensitiveColumnConversion.mts');
const qc = require('../core/dataEngine/queryCompiler');
const { migrationPlan } = require('../core/dataEngine/dataModel/migrationPlan');

const keys = scopeKeys();
const zoe = { user: { id: 'zoe' }, encryptionKey: crypto.randomBytes(32) };
const MIA = 'user:mia';
const ZOE = 'user:zoe';
const ALL = { where: '1=1', params: [] };
const FIELD = { id: 'fld_iban01', key: 'iban', name: 'IBAN', type: 'text', sensitive: true };
const TABLE = { id: 'tbl_acc01', key: 'accounts', fields: [{ id: 'fld_name01', key: 'name', name: 'Name', type: 'text' }, FIELD] };
const PLAIN_TABLE = { id: 'tbl_old01', key: 'contacts', fields: [{ id: 'fld_mail01', key: 'mail', name: 'Mail', type: 'text' }] };

/** @type {any} */ let dt;
/** @type {any} */ let store;

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}

/** @param {any} table @param {string} entity @param {Record<string, unknown>} values */
async function insert(table, entity, values) {
    const c = qc.compileInsert(table, values, { createdBy: 'mia', dialect: 'pg' });
    await store.exec(entity, entity, c.sql, c.params);
    return c.id;
}

/** @param {any} table @param {string} entity @param {Record<string, unknown>} [opts] */
async function list(table, entity, opts = {}) {
    const c = qc.compileRecordList(table, { limit: 100, dialect: 'pg', ...opts }, ALL);
    return (await store.query(entity, entity, c.sql, c.params)).rows;
}

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-m', name: 'org-m' }, { autoGrantTrial: false });
    await userStore.createOrganization({ id: 'org-zk', name: 'org-zk' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'mia', username: 'mia', email: 'mia@sensitive.test', passwordHash: 'x', role: 'user', organizationId: 'org-m', groups: [] });
    await userStore.createUser({ id: 'zoe', username: 'zoe', email: 'zoe@sensitive.test', passwordHash: 'x', role: 'user', organizationId: 'org-zk', groups: [] });
    await pg.query(`UPDATE users SET "createdAt" = NOW() + INTERVAL '1 day' WHERE id = 'zoe'`);
    await pg.query(`INSERT INTO config (key, value) VALUES ('crypto_transition_started_at', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [new Date(Date.now() - 86_400_000).toISOString()]);
    await require('../security/cryptoTransition.mts').start();
    await require('./scopeKeyStore.mts').initDB();
    await setTier('org-m', 'managed');
    await setTier('org-zk', 'zk');
    // Zoe signs in once: her own data scope is made, held by her alone (zero-knowledge, automations off).
    await runWithScopeSession(zoe, () => require('../security/scopeMembership.mts').ensureUserDataScope('zoe'));

    dt = await pgDatatableEngine([TABLE, PLAIN_TABLE]);
    store = withSensitiveValues(dt.store, datatableScopeOf);
    conversion.__setEngineForTests('datatable', store);
}, { timeout: 120_000 });
after(async () => {
    conversion.__setEngineForTests('datatable', null);
    await require('../security/cryptoTransition.mts').stop();
    await dt?.close();
    await close();
});
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

test('a sensitive value is never stored in clear, and its blind index sits next to it', async () => {
    await insert(TABLE, MIA, { name: 'Ada', iban: 'NL91ABNA0417164300' });
    const raw = await dt.rows('accounts');
    assert.strictEqual(raw.length, 1);
    assert.match(String(raw[0].iban), /^e2\.ud:mia:\d+\./);
    assert.match(String(raw[0].__bi_fld_iban01), /^bi1\./);
    assert.ok(!JSON.stringify(raw).includes('NL91ABNA0417164300'), 'the value is in the table in clear');
});

test('reading opens it; an exact filter finds it in any case; the index column is not handed out', async () => {
    const rows = await list(TABLE, MIA);
    assert.strictEqual(rows[0].iban, 'NL91ABNA0417164300');
    assert.ok(!('__bi_fld_iban01' in rows[0]));
    const hit = await list(TABLE, MIA, { filters: [{ field: 'iban', op: 'eq', value: 'nl91abna0417164300 ' }] });
    assert.strictEqual(hit.length, 1);
    const miss = await list(TABLE, MIA, { filters: [{ field: 'iban', op: 'eq', value: 'NL00' }] });
    assert.strictEqual(miss.length, 0);
    const other = await list(TABLE, MIA, { filters: [{ field: 'iban', op: 'neq', value: 'NL91ABNA0417164300' }] });
    assert.strictEqual(other.length, 0);
    const listed = await list(TABLE, MIA, { filters: [{ field: 'iban', op: 'in', value: ['x', 'NL91ABNA0417164300'] }] });
    assert.strictEqual(listed.length, 1);
});

test('sorting, a range, a text match and an aggregate on a sensitive field are refused with the reason', () => {
    assert.throws(() => qc.compileRecordList(TABLE, { orderBy: [{ field: 'iban' }], dialect: 'pg' }, ALL), /sensitive/);
    assert.throws(() => qc.compileRecordList(TABLE, { filters: [{ field: 'iban', op: 'gt', value: 'A' }], dialect: 'pg' }, ALL), /sensitive/);
    assert.throws(() => qc.compileRecordList(TABLE, { filters: [{ field: 'iban', op: 'contains', value: 'NL' }], dialect: 'pg' }, ALL), /sensitive/);
    assert.throws(() => qc.compileAggregate(TABLE, { groupBy: [{ field: 'iban' }], aggregates: [{ fn: 'count', field: '*', as: 'n' }], dialect: 'pg' }, ALL), /sensitive/);
});

test('a compiled sensitive value that skips the wrapper is refused, never written in clear', async () => {
    const c = qc.compileInsert(TABLE, { iban: 'NL02' }, { dialect: 'pg' });
    await assert.rejects(() => dt.store.exec(MIA, MIA, c.sql, c.params), /without being sealed/);
});

test('off to on with rows already there: found during and after the conversion; on to off brings them back', async () => {
    const before = { tables: [PLAIN_TABLE] };
    const onField = { ...PLAIN_TABLE.fields[0], sensitive: true, blindIndex: true };
    const on = { ...PLAIN_TABLE, fields: [onField] };
    await insert(PLAIN_TABLE, MIA, { mail: 'ada@example.test' });
    await insert(PLAIN_TABLE, MIA, { mail: 'bob@example.test' });
    for (const sql of migrationPlan(before, { tables: [on] }, { dialect: 'pg' })) await dt.pg.exec(sql);

    // During: still in clear, and the exact filter finds them through the clear value.
    assert.strictEqual((await list(on, MIA, { filters: [{ field: 'mail', op: 'eq', value: 'ada@example.test' }] })).length, 1);
    const field = { tableKey: 'contacts', fieldId: 'fld_mail01', fieldKey: 'mail', on: true };
    const target = { kind: /** @type {'datatable'} */ ('datatable'), entityId: MIA, ownerId: MIA };
    assert.strictEqual(await conversion.remainingRows(target, field), 2);
    const done = await conversion.convertField(target, field);
    assert.deepStrictEqual({ converted: done.converted, remaining: done.remaining }, { converted: 2, remaining: 0 });
    const raw = await dt.rows('contacts');
    assert.ok(raw.every((/** @type {any} */ r) => String(r.mail).startsWith('e2.') && String(r.__bi_fld_mail01).startsWith('bi1.')));
    assert.ok(!JSON.stringify(raw).includes('example.test'));
    assert.strictEqual((await list(on, MIA, { filters: [{ field: 'mail', op: 'eq', value: 'BOB@example.test' }] }))[0].mail, 'bob@example.test');

    // Off again: the field keeps its index column while the rows go back to clear.
    const off = { ...PLAIN_TABLE, fields: [{ ...onField, sensitive: false }] };
    assert.strictEqual((await list(off, MIA, { filters: [{ field: 'mail', op: 'eq', value: 'ada@example.test' }] })).length, 1, 'a sealed row is found while it waits');
    const back = await conversion.convertField(target, { ...field, on: false });
    assert.strictEqual(back.remaining, 0);
    const plain = await dt.rows('contacts');
    assert.deepStrictEqual(plain.map((/** @type {any} */ r) => r.mail).sort(), ['ada@example.test', 'bob@example.test']);
    assert.ok(plain.every((/** @type {any} */ r) => r.__bi_fld_mail01 === null));
});

test('a 3am automation reads a managed member\'s personal table; on zero-knowledge without escrow it gets the refusal', async () => {
    const rows = await runWithoutScopeSession(() => list(TABLE, MIA));
    assert.strictEqual(rows[0].iban, 'NL91ABNA0417164300');

    await runWithScopeSession(zoe, () => insert(TABLE, ZOE, { name: 'Zed', iban: 'DE89370400440532013000' }));
    assert.strictEqual((await runWithScopeSession(zoe, () => list(TABLE, ZOE)))[0].iban, 'DE89370400440532013000');
    keys.forgetKeys();
    await assert.rejects(() => runWithoutScopeSession(() => list(TABLE, ZOE)), (/** @type {any} */ err) => {
        assert.strictEqual(err.code, 'scope_automations_off');
        assert.match(err.message, /Automations are off/);
        return true;
    });
});
