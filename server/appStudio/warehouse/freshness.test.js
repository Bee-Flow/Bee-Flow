'use strict';

/**
 * How fresh a raw table is (freshness.mts): the measured lag of a database source that polls every
 * minute stays under two minutes, the state against the owner's goal, and the one notice and mail
 * per change of state that name only the table and how far behind it is.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/freshness.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { databaseSourceReader } = require('./databaseSource.mts');
const { freshnessOf, lagAtEnd, lagNow, instantOf, minutesBehind, freshnessTargetOf } = require('./freshness.mts');
const { sendFreshnessNotice, noticeWords } = require('./freshnessNotice.mts');
const { freshnessPass } = require('./freshnessPass.mts');

const wh = useWarehouseApp(test);
const CONN = '11111111-2222-3333-4444-555555555555';
// The raw table of the kit has a text column `email`: the test keeps the time of the change in it, as the source's change column.
const DB = { id: 'src_contacts', name: 'Orders database', kind: 'database', database: { engine: 'postgres', connection: CONN, relation: 'orders', columns: ['ext_id', 'email', 'amount'] },
    load: { target: wh.raw.id, strategy: 'incremental', key: ['ext_id'], cursor: { field: 'email', kind: 'timestamp' }, schedule: { everyMinutes: 1 }, freshness: { targetMinutes: 2 } } };

test('a database source that polls every minute is never more than two minutes behind, measured at the end of each run', async (t) => {
    wh.model = { ...wh.model, connectors: [DB] };
    await wh.open();
    let clock = Date.parse('2026-12-11T10:00:00.000Z');
    t.mock.method(Date, 'now', () => clock);
    // The source: a row changes every 20 seconds; the database answers what changed since the cursor asked for.
    const changes = [];
    const read = async (_creds, sql, values) => {
        const since = values[0] ? Date.parse(values[0]) : -Infinity;
        const rows = changes.filter((c) => c.at >= since).map((c) => ({ ext_id: `k${c.n}`, email: new Date(c.at).toISOString(), amount: c.n }));
        return { rows, truncated: false };
    };
    const deps = { postgresCreds: async () => ({ host: 'h', port: 5432, database: 'd', user: 'u', password: 'p', sslmode: 'require' }), firebirdCreds: async () => null, postgres: read, firebird: async () => { throw new Error('unused'); } };
    const reader = databaseSourceReader(DB, wh.app, DB.load, deps);
    const lags = [];
    let n = 0;
    for (let minute = 1; minute <= 5; minute++) {
        // A minute passes (the schedule's floor is a minute), with three changes in it.
        for (let s = 0; s < 3; s++) { clock += 20_000; changes.push({ n: ++n, at: clock }); }
        const out = await runLoadJob(wh.job(String(minute), { sourceId: DB.id }), wh.ctx(), wh.loadDeps(reader));
        assert.equal(out.status, 'done', out.error);
        lags.push(out.lagSeconds);
        // What the table shows between runs: the lag grows by the time since the run ended, never past the interval plus the run.
        const worst = lagNow({ lagSeconds: out.lagSeconds, endedAt: clock }, clock + 59_000);
        assert.ok(worst < 120, `the lag stays under two minutes (${worst} s)`);
    }
    assert.ok(lags.every((s) => s !== null && s <= 20), `at the end of a run the table is at most the last change behind (${lags.join(', ')})`);
    const rows = await wh.rows(`SELECT count(*)::int AS c FROM "${wh.raw['key']}"`);
    assert.equal(rows[0].c, 15, 'every change arrived once');
    assert.equal(freshnessOf(lagNow({ lagSeconds: lags[4], endedAt: clock }, clock + 59_000), freshnessTargetOf(DB)).state, 'fresh');
});

test('the lag by its words: a time cursor gives the newest change, no cursor the start of the run, a push source none of its own', () => {
    const now = Date.parse('2026-12-11T10:10:00.000Z');
    const load = { cursor: { field: 'c', kind: 'timestamp', timezone: 'Europe/Amsterdam' } };
    assert.equal(lagAtEnd({ now, startedAt: now - 5000, cursor: '2026-12-11T10:08:00.000Z', load, push: false }), 120);
    assert.equal(lagAtEnd({ now, startedAt: now - 5000, cursor: '2026-12-11 11:08:00', load, push: false }), 120, 'a time without a zone is read in the zone of the source');
    assert.equal(lagAtEnd({ now, startedAt: now - 5000, cursor: null, load, push: false }), null, 'a source that gave no time says nothing');
    assert.equal(lagAtEnd({ now, startedAt: now - 5000, cursor: null, load: {}, push: false }), 5, 'without a time cursor: since the start of the run');
    assert.equal(lagAtEnd({ now, startedAt: now - 5000, cursor: null, load: {}, push: true }), 0);
    assert.equal(lagNow({ lagSeconds: 10, endedAt: '2026-12-11T10:09:00.000Z' }, now), 70);
    assert.equal(lagNow({ lagSeconds: null, endedAt: null }, now), null);
    assert.equal(instantOf('nonsense', 'UTC'), null);
    assert.deepEqual(freshnessOf(130, 2), { lagSeconds: 130, targetMinutes: 2, state: 'late' });
    assert.equal(freshnessOf(120, 2).state, 'fresh');
    assert.equal(freshnessOf(5, null).state, 'none');
    assert.equal(freshnessOf(null, 2).state, 'unknown');
    assert.equal(freshnessTargetOf({ load: { freshness: { targetMinutes: 15 } } }), 15);
    assert.equal(freshnessTargetOf({ load: { freshness: { targetMinutes: 0 } } }), null);
    assert.equal(minutesBehind(61), 2);
    assert.equal(minutesBehind(0), 1);
});

function noticeKit() {
    const sent = { notices: [], mails: [] };
    const deps = {
        notify: async (n) => { sent.notices.push(n); },
        getUser: async () => ({ email: 'owner@example.test' }),
        localeOf: async () => 'en',
        translate: async (_l, key) => key,
        sendMail: async (m) => { sent.mails.push(m); },
        mailConfigured: async () => true,
        log: { warn: () => {} },
    };
    return { sent, deps };
}

test('the mail holds only the name of the table and how far behind it is: not the app, the source, the owner or a value', async () => {
    const { sent, deps } = noticeKit();
    await sendFreshnessNotice({ ownerId: 'owner-1', appId: 'app-7', state: 'late', table: 'Orders (raw)', lagSeconds: 190 }, deps);
    assert.equal(sent.mails.length, 1);
    const [mail] = sent.mails;
    assert.equal(mail.text, 'Orders (raw) is 4 min behind.');
    assert.equal(mail.subject, 'Orders (raw) is behind');
    assert.equal(mail.html, '<p>Orders (raw) is 4 min behind.</p>');
    for (const text of [mail.text, mail.subject, mail.html]) assert.ok(!/app-7|owner|Orders database|src_/.test(text), text);
    assert.equal(sent.notices.length, 1, 'one notice in the app');
    assert.equal(sent.notices[0].message, mail.text);
    assert.deepEqual(sent.notices[0].words.message.vars, { table: 'Orders (raw)', minutes: 4 });
    assert.equal(noticeWords('fresh', 'T', 1).message, 'T is up to date again (1 min behind).');
    // A name with markup is escaped in the mail.
    await sendFreshnessNotice({ ownerId: 'o', appId: 'a', state: 'late', table: '<b>x</b>', lagSeconds: 60 }, deps);
    assert.equal(sent.mails[1].html, '<p>&#60;b&#62;x&#60;/b&#62; is 1 min behind.</p>');
});

test('one notice per change of state: late once, fresh again once, and a first reading inside the goal says nothing', async () => {
    const { sent, deps } = noticeKit();
    let state = null;
    let lag = 60;
    const goal = () => ({ appId: 'app-1', sourceId: 'src_a', ownerId: 'owner-1', orgId: null, state, targetMinutes: 2, lagSeconds: lag, endedAt: new Date(1_000).toISOString() });
    const modelOf = (kind) => ({ tables: [{ id: 'tbl_a', key: 'orders', name: kind === 'push' ? 'Pushed' : 'Orders' }], connectors: [{ id: 'src_a', kind, load: { target: 'tbl_a' } }] });
    const pass = { goals: async () => [goal()], model: async () => modelOf('rest'), waitingAges: async () => new Map(), availability: async () => true, now: () => 1_000,
        setState: async (_a, _s, s) => { state = s; }, notify: (c) => sendFreshnessNotice(c, deps) };
    assert.equal(await freshnessPass(pass), 0, 'first reading, inside the goal: no notice');
    assert.equal(state, 'fresh');
    lag = 300;
    assert.equal(await freshnessPass(pass), 1, 'now late: one notice');
    assert.equal(await freshnessPass(pass), 0, 'still late: no second notice');
    lag = 30;
    assert.equal(await freshnessPass(pass), 1, 'inside the goal again: one notice');
    assert.deepEqual(sent.notices.map((n) => n.words.title.id), ['studio_warehouse.fresh_late_title', 'studio_warehouse.fresh_fresh_title']);
    // A table of an organisation whose warehouse is off is left alone.
    lag = 600; state = 'fresh';
    assert.equal(await freshnessPass({ ...pass, availability: async () => false }), 0);
    // A push source is behind by the age of its oldest waiting event.
    state = null;
    assert.equal(await freshnessPass({ ...pass, model: async () => modelOf('push'), waitingAges: async (_a, _o, ids) => new Map(ids.map((id) => [id, 400])) }), 1);
});

test('a table behind its goal is a finding of the watch after a go-live, and its notice names the table and nothing of a row', async () => {
    const { freshnessSignal } = require('./freshnessSignal.mts');
    const { tablesOfFindings } = require('../goLive/watch.mts');
    const { noticeWords: watchWords } = require('../goLive/watchNotice.mts');
    const signal = freshnessSignal({ lateTables: async (appId) => (appId === 'app-1' ? [{ name: 'Orders (raw)', lagMinutes: 12, targetMinutes: 5 }] : []) });
    assert.equal(signal.name, 'table_late');
    const found = await signal.read({ appId: 'app-1', version: 3, previousVersion: 2, since: '', until: '' });
    assert.deepEqual(found, [{ code: 'table_late', table: 'Orders (raw)', now: 12, before: 5 }]);
    assert.deepEqual(await signal.read({ appId: 'app-2', version: 3, previousVersion: 2, since: '', until: '' }), []);
    assert.deepEqual(tablesOfFindings([...found, { code: 'error_rate', actionId: 'a' }]), ['Orders (raw)']);
    const words = watchWords({ appId: 'app-1', appName: 'Sales', ownerId: 'o', version: 3, actions: [], tables: ['Orders (raw)'] });
    assert.match(words.message, /these tables are behind the goal that was set for them: Orders \(raw\)/);
    // The default watch asks it beside the others.
    const { defaultWatchDeps } = require('../goLive/watch.mts');
    assert.deepEqual(defaultWatchDeps().signals.map((s) => s.name), ['table_late']);
});
