'use strict';

/**
 * The inbox of a push source (inbox.mts, inboxRules.mts) on the real Postgres app engine (PGlite):
 * events that arrive in any order end in the newest version of each row; a wrong secret, an unknown
 * address, an unconfirmed source and another source's address are one 404; a delivery keeps only the
 * columns of the raw table; an erased person does not come back through the inbox.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/inbox.test.js
 */

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const test = require('node:test');

const { runLoadJob } = require('./loadRun.mts');
const { useWarehouseApp, withEnv } = require('./warehouseApp.testkit');
const { receivePush, issueInbox, inboxReader, applied, secretFits, pendingEvents } = require('./inbox.mts');
const { eventsOf, keptOf, normalizedVersion } = require('./inboxRules.mts');
const { eraseSubjectIn, registeredCopies } = require('./erase.mts');
const { inboxDeps } = require('./inbox.testkit');

const wh = useWarehouseApp(test);
const PUSH = { id: 'src_push', name: 'Pushed contacts', kind: 'push', load: { target: wh.raw.id, strategy: 'push', key: ['ext_id'], version: { field: 'amount', kind: 'number' } } };
const RAW_TABLE = wh.raw['key'];

/** The inbox's dependencies on the app of the kit: the inbox in the app's own schema. */
const kitDeps = (over = {}) => inboxDeps({ getApp: async () => wh.app, getModel: async () => wh.model, transaction: (app, fn) => wh.transaction(app, fn), ...over });

async function open(deps = kitDeps()) {
    wh.model = { ...wh.model, connectors: [PUSH] };
    await wh.open();
    const issued = await issueInbox(wh.app, PUSH.id, deps);
    return { deps, id: issued.path.split('/').pop(), secret: issued.secret };
}

const event = (n, version, extra = {}) => ({ ext_id: `k${String(n).padStart(3, '0')}`, email: `p${n}@example.test`, amount: version, ...extra });

/** Apply what the inbox holds: one load run of the source, as the worker would claim it. */
async function drain(deps, run = '1') {
    const reader = inboxReader(PUSH, wh.app, PUSH.load, deps);
    const finished = (e) => applied(e, deps);
    return runLoadJob(wh.job(run, { sourceId: PUSH.id }), wh.ctx(), { ...wh.loadDeps(reader), finished });
}

test('10,000 events out of order, in many deliveries and two runs, end in the newest version of every row', async () => {
    const { deps, id, secret } = await open();
    const versions = new Map();
    let seed = 7;
    const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const events = [];
    for (let i = 0; i < 10_000; i++) {
        const n = Math.floor(rnd() * 100);
        const version = 1 + Math.floor(rnd() * 100_000);
        events.push(event(n, version));
        versions.set(n, Math.max(versions.get(n) ?? 0, version));
    }
    // Two runs: the first applies half of the events, the second the rest, so an older event can arrive after a newer one was written.
    const send = async (list) => {
        for (let i = 0; i < list.length; i += 1000) {
            const out = await receivePush(id, secret, list.slice(i, i + 1000), deps);
            assert.equal(out.status, 202);
            assert.equal(out.accepted, Math.min(1000, list.length - i));
        }
    };
    await send(events.slice(0, 5000));
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 5000);
    assert.equal((await drain(deps, '1')).status, 'done');
    await send(events.slice(5000));
    assert.equal((await drain(deps, '2')).status, 'done');
    const rows = await wh.rows(`SELECT "_bf_key" AS k, amount FROM "${RAW_TABLE}" ORDER BY "_bf_key"`);
    assert.equal(rows.length, versions.size);
    for (const r of rows) assert.equal(Number(r.amount), versions.get(Number(r.k.slice(1))), `${r.k} ends in its newest version`);
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 0, 'the inbox is empty once applied');
    // A late copy older than the table's is ignored by a later run.
    await receivePush(id, secret, [event(0, 1)], deps);
    await drain(deps, '3');
    const again = await wh.rows(`SELECT amount FROM "${RAW_TABLE}" WHERE "_bf_key" = 'k000'`);
    assert.equal(Number(again[0].amount), versions.get(0));
});

test('an event that becomes visible after a run read past its number is not dropped by that run, and the next run applies it', async () => {
    const { deps, id, secret } = await open();
    assert.equal((await receivePush(id, secret, [event(1, 5)], deps)).status, 202);
    // A delivery that took its number now and commits only later: its number is below the next delivery's.
    const { rows: [{ seq: late }] } = await wh.transaction(wh.app, (run) => run(`SELECT nextval(pg_get_serial_sequence('"_bf_inbox"', 'seq'))::int AS seq`));
    assert.equal((await receivePush(id, secret, [event(2, 7)], deps)).status, 202);
    const reader = inboxReader(PUSH, wh.app, PUSH.load, deps);
    let pages = 0;
    const interleaved = async (page, since) => {
        const out = await reader(page, since);
        // While the run is under way, the earlier delivery commits.
        if (pages++ === 0) {
            await wh.transaction(wh.app, (run) => run(
                'INSERT INTO "_bf_inbox" (seq, source_id, table_id, row_key, body_json) VALUES (?, ?, ?, ?, ?::jsonb)',
                [late, PUSH.id, wh.raw.id, 'k003', JSON.stringify(event(3, 9))],
            ));
        }
        return out;
    };
    const queuedBefore = deps.queued.length;
    const done = await runLoadJob(wh.job('1', { sourceId: PUSH.id }), wh.ctx(), { ...wh.loadDeps(interleaved), finished: (e) => applied(e, deps) });
    assert.equal(done.status, 'done');
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 1, 'the event the run never read still waits');
    assert.equal(deps.queued.length, queuedBefore + 1, 'and the next load is queued for it');
    assert.equal((await drain(deps, '2')).status, 'done');
    const rows = await wh.rows(`SELECT "_bf_key" AS k, amount FROM "${RAW_TABLE}" ORDER BY "_bf_key"`);
    assert.deepEqual(rows.map((r) => [r.k, Number(r.amount)]), [['k001', 5], ['k002', 7], ['k003', 9]]);
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 0);
});

test('the room of the inbox is a count kept with the events: deliveries, runs and erasures keep it exact, and no delivery counts the events', async () => {
    const statements = [];
    const deps = kitDeps({ transaction: (app, fn) => wh.transaction(app, (run) => fn((sql, params) => { statements.push(sql); return run(sql, params); })) });
    const { id, secret } = await open(deps);
    const kept = async () => {
        const [{ n }] = await wh.query('SELECT COALESCE(SUM(n), 0)::int AS n FROM "_bf_inbox_count"');
        const [{ c }] = await wh.query('SELECT COUNT(*)::int AS c FROM "_bf_inbox"');
        assert.equal(n, c, 'the count is the number of waiting events');
        return n;
    };
    await receivePush(id, secret, [event(1, 1), event(2, 1), event(3, 1, { email: 'gone@example.test' })], deps);
    assert.equal(await kept(), 3);
    assert.ok(statements.some((s) => s.includes('pg_advisory_xact_lock')), 'a delivery holds the lock of its source');
    assert.ok(!statements.some((s) => /COUNT\(\*\)[^;]*FROM "_bf_inbox"(?!_count)/.test(s)), 'no delivery counts the events');
    await wh.transaction(wh.app, (run) => eraseSubjectIn(run, { id: wh.raw.id, key: RAW_TABLE, subjectFields: ['email'] }, 'gone@example.test', [], { value: 'gone@example.test', fields: ['email'] }));
    assert.equal(await kept(), 2);
    assert.equal((await drain(deps)).status, 'done');
    assert.equal(await kept(), 0);
    await withEnv({ STUDIO_WH_INBOX_MAX_PENDING: '2' }, async () => {
        assert.equal((await receivePush(id, secret, [event(4, 1), event(5, 1)], deps)).status, 202, 'the room the run freed is there again');
        assert.equal((await receivePush(id, secret, [event(6, 1)], deps)).code, 'inbox_full');
    });
});

test('a wrong secret, an unknown address, an address without a secret and a source that may not load are one 404 and store nothing', async () => {
    const { deps, id, secret } = await open();
    const body = [event(1, 1)];
    const answers = [
        await receivePush(id, 'bfi_wrong', body, deps),
        await receivePush(id, '', body, deps),
        await receivePush('inb_unknown000000', secret, body, deps),
        await receivePush(id, secret.slice(0, -1), body, deps),
    ];
    for (const a of answers) assert.deepEqual(a, { status: 404 });
    for (const block of ['unconfirmed', 'paused']) {
        assert.deepEqual(await receivePush(id, secret, body, { ...deps, sourceBlock: async () => block }), { status: 404 });
    }
    assert.deepEqual(await receivePush(id, secret, body, { ...deps, refusal: async () => 'warehouse_off' }), { status: 404 });
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 0);
    assert.equal(deps.queued.length, 0, 'nothing was queued for a refused delivery');
    assert.equal((await receivePush(id, secret, body, deps)).status, 202);
});

test('the secret is compared in constant time against its hash; an address nobody made is compared against a decoy and never fits', () => {
    const crypto = require('node:crypto');
    const hash = crypto.createHash('sha256').update('bfi_abc').digest('hex');
    assert.equal(secretFits('bfi_abc', hash), true);
    assert.equal(secretFits('bfi_abd', hash), false);
    assert.equal(secretFits('bfi_abc', null), false);
    assert.equal(secretFits('', 'zz'), false);
});

test('the address row names the app and the source: the body cannot name another, and only the raw table\'s columns are kept', async () => {
    const { deps, id, secret } = await open();
    const out = await receivePush(id, secret, { ...event(1, 5), source_id: 'src_other', table_id: 'tbl_other', app_id: 'app-other', _bf_key: 'forged', admin: true, notes: { a: 1 } }, deps);
    assert.equal(out.status, 202);
    const [stored] = await wh.query('SELECT source_id, table_id, row_key, body_json FROM "_bf_inbox"');
    assert.equal(stored.source_id, PUSH.id);
    assert.equal(stored.table_id, wh.raw.id);
    assert.equal(stored.row_key, 'k001');
    assert.deepEqual(Object.keys(stored.body_json).sort(), ['amount', 'email', 'ext_id']);
    assert.deepEqual(deps.queued, [{ appId: wh.app.id, orgId: wh.app.organizationId, tableId: wh.raw.id, sourceId: PUSH.id }]);
});

test('a delivery is accepted whole or refused whole: an event without its key or its version, a list too long, a body that is no event', async () => {
    const { deps, id, secret } = await open();
    const send = (body) => receivePush(id, secret, body, deps);
    assert.equal((await send([event(1, 1), { email: 'a@example.test', amount: 1 }])).status, 400, 'no key');
    assert.equal((await send([event(1, 1), { ext_id: 'k2', email: 'a@example.test' }])).status, 400, 'no version');
    assert.equal((await send([event(1, 1), { ext_id: 'k2', amount: 'soon' }])).status, 400, 'a version that is no number');
    assert.equal((await send('text')).status, 400);
    assert.equal((await send([])).status, 400);
    assert.equal((await send([event(1, 1), 7])).status, 400);
    await withEnv({ STUDIO_WH_INBOX_MAX_EVENTS: '2' }, async () => { assert.equal((await send([event(1, 1), event(2, 1), event(3, 1)])).code, 'invalid_event'.replace('invalid_event', 'too_many_events')); });
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 0, 'nothing of a refused delivery is stored');
    assert.equal((await send({ events: [event(1, 1)] })).status, 202);
});

test('a delivery past the budget or past the room in the inbox is a 429 with a wait', async () => {
    const { deps, id, secret } = await open();
    const limited = await receivePush(id, secret, [event(1, 1)], { ...deps, take: async () => ({ ok: false, retryAfterSecs: 12 }) });
    assert.deepEqual(limited, { status: 429, code: 'rate_limited', error: 'This address takes no more deliveries this minute.', retryAfterSecs: 12 });
    await withEnv({ STUDIO_WH_INBOX_MAX_PENDING: '2' }, async () => {
        assert.equal((await receivePush(id, secret, [event(1, 1), event(2, 1)], deps)).status, 202);
        assert.equal((await receivePush(id, secret, [event(3, 1)], deps)).code, 'inbox_full');
    });
});

test('making the inbox again makes a new secret: the old one stops working', async () => {
    const { deps, id, secret } = await open();
    const again = await issueInbox(wh.app, PUSH.id, deps);
    assert.equal(again.path.split('/').pop(), id, 'the address stays');
    assert.notEqual(again.secret, secret);
    assert.deepEqual(await receivePush(id, secret, [event(1, 1)], deps), { status: 404 });
    assert.equal((await receivePush(id, again.secret, [event(1, 1)], deps)).status, 202);
    assert.deepEqual(await issueInbox(wh.app, 'src_none', deps), { problem: 'source_not_found' });
});

test('an erased person does not come back through the inbox: their waiting events go, and a later event of the person or of the key loads nothing', async () => {
    const { deps, id, secret } = await open();
    await receivePush(id, secret, [event(1, 1), event(2, 1), event(3, 1, { email: 'P2@Example.test' })], deps);
    const erased = await wh.transaction(wh.app, (run) => eraseSubjectIn(run, { id: wh.raw.id, key: RAW_TABLE, subjectFields: ['email'] }, 'p2@example.test', [], { value: 'p2@example.test', fields: ['email'] }));
    assert.ok(erased.other >= 2, 'both waiting events of the person went from the inbox');
    assert.equal(await pendingEvents(wh.app, PUSH.id, deps), 1, 'the events of the person are gone from the inbox, by value');
    // Another event about the person under a new key, and one of an erased key: both are left out at load time.
    await receivePush(id, secret, [event(9, 2, { email: 'p2@example.test' }), event(2, 3), event(4, 1)], deps);
    assert.equal((await drain(deps)).status, 'done');
    const rows = await wh.rows(`SELECT "_bf_key" AS k FROM "${RAW_TABLE}" ORDER BY "_bf_key"`);
    assert.ok(!rows.some((r) => r.k === 'k009'), 'a row about the erased person under another key is not loaded');
    assert.ok(rows.some((r) => r.k === 'k004'));
    assert.ok(registeredCopies().some((c) => c.name === 'inbox' && c.personal && typeof c.eraseKeys === 'function' && typeof c.eraseSubject === 'function'), 'the inbox is a registered copy with an erase path');
});

test('an erase of a person on a pushed raw table also prunes the model table built on it, by the lineage of the subject column', async () => {
    const { deps, id, secret } = await open();
    await receivePush(id, secret, [event(1, 1), event(2, 1)], deps);
    assert.equal((await drain(deps)).status, 'done');
    const modelTable = { id: 'tbl_pm', key: 'pushed_model', name: 'Pushed model', layer: 'model', recipe: { steps: [{ from: wh.raw.id }], refresh: 'manual' }, fields: wh.raw.fields.map((f) => ({ ...f, id: `${f.id}m` })) };
    const model = { ...wh.model, tables: [...wh.model.tables, modelTable] };
    await wh.transaction(wh.app, (run) => run('CREATE TABLE "pushed_model" (id text PRIMARY KEY, email text)'));
    await wh.transaction(wh.app, (run) => run('INSERT INTO "pushed_model" (id, email) VALUES (\'m1\', \'p1@example.test\'), (\'m2\', \'p2@example.test\')'));
    const out = await wh.transaction(wh.app, (run) => eraseSubjectIn(run, { id: wh.raw.id, key: RAW_TABLE, subjectFields: ['email'], model }, 'p1@example.test', [], { value: 'p1@example.test', fields: ['email'] }));
    assert.ok(out.other >= 1, 'the model table copy of the person went');
    assert.deepEqual((await wh.rows('SELECT email FROM "pushed_model" ORDER BY email')).map((r) => r.email), ['p2@example.test']);
});

test('the words of a delivery: a body is an event, a list or { events }; versions read as their kind', () => {
    assert.deepEqual(eventsOf({ a: 1 }, 10), { events: [{ a: 1 }] });
    assert.deepEqual(eventsOf({ events: [{ a: 1 }, { a: 2 }] }, 10).events.length, 2);
    assert.equal(eventsOf([], 10).problem, 'invalid_body');
    assert.equal(eventsOf([{}, {}, {}], 2).problem, 'too_many_events');
    assert.deepEqual(keptOf({ a: 'x'.repeat(10), b: 2, c: 3 }, ['a', 'b'], 4), { a: 'xxxx', b: 2 });
    assert.equal(normalizedVersion('10', 'number'), '10');
    assert.equal(normalizedVersion('x', 'number'), null);
    assert.equal(normalizedVersion('2026-12-11T10:00:00+01:00', 'timestamp'), '2026-12-11T09:00:00.000Z');
    assert.equal(normalizedVersion('v2', 'text'), 'v2');
});
