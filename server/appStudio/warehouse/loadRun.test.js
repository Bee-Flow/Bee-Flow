'use strict';

/**
 * A load run (loadRun.mts) through the bulk write guard (bulkWriteGuard.mts) on the real Postgres
 * app engine (PGlite): the guard against the bookkeeping of the one-row path, a run killed in the
 * middle of a chunk that goes on without duplicates or gaps, an erased key that a full load does
 * not bring back, a reject that keeps only key, field and cell text, and a run stopped by the
 * quota with a sentence that names the env value.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/loadRun.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, sourceRow, withEnv } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { connectorReader } = require('./sourceReaders.mts');
const { writeChunk } = require('./bulkWriteGuard.mts');
const { eraseFromTable } = require('./warehouseService.mts');

const wh = useWarehouseApp(test);

/**
 * The oracle: what the one-row path (records.js writeRecord, then bookkeeping.mts) leaves after
 * writing the same rows one at a time by key: a create counts +1 and bumps the version, an update
 * that changes a value bumps the version, an unchanged write changes nothing.
 */
function oneRowPath(batches) {
    const rows = new Map();
    let count = 0; let changedSomething = false;
    for (const batch of batches) {
        for (const r of batch) {
            const was = rows.get(r.key);
            if (!was) { count++; changedSomething = true; } else if (JSON.stringify(was) !== JSON.stringify(r.values)) changedSomething = true;
            rows.set(r.key, r.values);
        }
    }
    return { rows, count, changedSomething };
}

test('the guard leaves what the one-row path leaves: the rows by key, the row count, a version bump only on change', async () => {
    await wh.open();
    const fields = wh.raw.fields.map((f) => ({ key: f.key, type: f.type }));
    const table = { id: wh.raw.id, key: wh.raw.key, fields };
    const asRow = (n, bump) => { const v = sourceRow(n, bump); return { key: v.ext_id, values: v }; };
    const batches = [
        [asRow(1), asRow(2), asRow(3), asRow(2, 10)],          // a key twice in one chunk: the last one read wins
        [asRow(3), asRow(4)],                                  // 3 unchanged, 4 new
        [asRow(1, 5), asRow(5)],                               // 1 changed, 5 new
        [asRow(5)],                                            // nothing changes
    ];
    const guard = wh.guard();
    const versionsAfter = [];
    for (const [i, batch] of batches.entries()) {
        await writeChunk(wh.app, table, batch, { run: String(i + 1), ensure: i === 0 }, guard);
        versionsAfter.push(wh.versions);
    }
    const oracle = oneRowPath(batches);
    const stored = await wh.rows();
    assert.deepEqual(stored.map((r) => [r._bf_key, r.email, Number(r.amount)]), [...oracle.rows].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v.email, v.amount]));
    assert.equal(wh.counts.get(wh.raw.key), oracle.count, 'the row count is what the creates of the one-row path count');
    assert.equal(stored.length, oracle.count);
    assert.deepEqual(versionsAfter, [1, 2, 3, 3], 'a chunk that changes rows bumps the version once; one that changes nothing does not');
    assert.equal(Number(stored.find((r) => r._bf_key === 'k00003')._bf_run), 1, 'an unchanged row keeps the run that last changed it');
});

test('a run killed in the middle of a chunk goes on from its checkpoint: no duplicate rows and no gaps', async () => {
    await withEnv({ STUDIO_WH_CHUNK_ROWS: '40' }, async () => {
        await wh.open();
        const source = wh.pagedSource(10, 100);
        // Three chunks a page; the 14th chunk transaction is the second chunk of the fifth page.
        const killed = await runLoadJob(wh.job('7'), wh.ctx(), wh.loadDeps(source, wh.guard({ crashAt: 14 })));
        assert.equal(killed.status, 'failed', 'the process died here; what it answered never reached the queue');
        const before = await wh.rows();
        assert.ok(before.length >= 400 && before.length < 500, `the pages before the kill stay (${before.length})`);
        const lastBeat = wh.beats[wh.beats.length - 1];
        const resumed = await runLoadJob(wh.job('7', { attempt: 2, counts: lastBeat }), wh.ctx(), wh.loadDeps(source));
        assert.equal(resumed.status, 'done');
        const after = await wh.rows();
        assert.equal(after.length, 1000);
        assert.equal(new Set(after.map((r) => r._bf_key)).size, 1000, 'no duplicates');
        assert.deepEqual(after.map((r) => r._bf_key), Array.from({ length: 1000 }, (_x, n) => sourceRow(n).ext_id), 'no gaps');
        assert.equal(wh.counts.get(wh.raw.key), 1000, 'each row counted once');
        assert.equal(resumed.inserted, 1000, 'the counts go on from the first claim');
        const state = await wh.query('SELECT run, done FROM "_bf_load_state"');
        assert.deepEqual(state.map((s) => [Number(s.run), s.done]), [[7, true]]);
    });
});

test('an erased key does not come back with the next full load (the person found without regard to case)', async () => {
    await wh.open();
    const source = wh.pagedSource(1, 20);
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(source))).status, 'done');
    const audits = [];
    const erased = await eraseFromTable(wh.app, wh.raw.id, { subject: 'P3@Example.TEST' }, wh.owner, {
        getModel: async () => wh.model, transaction: wh.transaction,
        afterErase: async (_app, _model, key, removed) => { wh.counts.set(key, wh.counts.get(key) - removed); },
        audit: async (event, target, userId, details) => { audits.push({ event, details }); },
    });
    assert.deepEqual(erased, { keys: 1, rows: 1, rejects: 0 });
    assert.deepEqual(audits, [{ event: 'studio_wh_erase', details: { tableId: wh.raw.id, keyCount: 1, rows: 1, rejects: 0 } }], 'the audit names counts, never the person');
    const second = await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(source));
    assert.equal(second.status, 'done');
    const keys = (await wh.rows()).map((r) => r._bf_key);
    assert.equal(keys.length, 19);
    assert.ok(!keys.includes('k00003'), 'the erased key stays out');
    const kept = await wh.query('SELECT key_hash FROM "_bf_suppressed"');
    assert.ok(kept.length === 2 && !JSON.stringify(kept).includes('k00003'), 'the suppression keeps hashes (the key, the person), never the key');
});

test('erasing a person: an e-mail address whatever its capitals and spaces, any other value exactly', async () => {
    await wh.open();
    const rows = [
        { ext_id: 'k1', email: 'AB12', amount: 1 },
        { ext_id: 'k2', email: 'ab12', amount: 2 },
        { ext_id: 'k3', email: ' Sanne@Example.test ', amount: 3 },
    ];
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows, next: null })))).status, 'done');
    const deps = { getModel: async () => wh.model, transaction: wh.transaction, afterErase: async () => {}, audit: async () => {} };
    assert.deepEqual(await eraseFromTable(wh.app, wh.raw.id, { subject: 'ab12' }, wh.owner, deps), { keys: 1, rows: 1, rejects: 0 }, 'a customer number: another one in capitals stays');
    assert.deepEqual(await eraseFromTable(wh.app, wh.raw.id, { subject: 'sanne@example.TEST' }, wh.owner, deps), { keys: 1, rows: 1, rejects: 0 }, 'an e-mail address: capitals and spaces aside');
    assert.deepEqual((await wh.rows()).map((r) => r._bf_key), ['k1']);
});

test('an erase queues the refresh of the model tables that read the raw table, a manual one too; an erase that finds nobody queues nothing', async () => {
    await wh.open();
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 5)))).status, 'done');
    const grouped = {
        id: 'tbl_grp101', key: 'per_amount', name: 'Per amount', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
        recipe: { steps: [{ from: wh.raw.id }, { group: { by: ['amount'], aggregates: { n: 'count()' } } }], refresh: 'manual' },
        fields: [{ id: 'fg_amount', key: 'amount', type: 'number' }, { id: 'fg_n', key: 'n', type: 'number' }],
    };
    const model = { ...wh.model, tables: [...wh.model.tables, grouped] };
    const queued = [];
    const deps = {
        getModel: async () => model, transaction: wh.transaction, afterErase: async () => {}, audit: async () => {},
        queue: { enqueue: async (j) => { queued.push(j); return { jobId: '1', existing: false }; } },
    };
    await eraseFromTable(wh.app, wh.raw.id, { subject: 'nobody@example.test' }, wh.owner, deps);
    assert.deepEqual(queued, [], 'nothing was erased, nothing to fill again');
    await eraseFromTable(wh.app, wh.raw.id, { subject: 'p2@example.test' }, wh.owner, deps);
    assert.deepEqual(queued.map((j) => [j.tableId, j.kind, j.trigger]), [[grouped.id, 'refresh', 'erase']]);
});

test('an erased person does not come back under another key, and their rejects go with them', async () => {
    await wh.open();
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 5)))).status, 'done');
    // A reject of a row whose key never reached the table, in the subject column: found by the person too.
    await wh.transaction(wh.app, (run) => run(`INSERT INTO "_bf_rejects" (run, table_id, row_key, field, cell_text, reason) VALUES (1, ?, 'kx', 'email', ' P3@example.test ', 'invalid')`, [wh.raw.id]));
    const deps = { getModel: async () => wh.model, transaction: wh.transaction, afterErase: async () => {}, audit: async () => {} };
    const erased = await eraseFromTable(wh.app, wh.raw.id, { subject: 'p3@example.test' }, wh.owner, deps);
    assert.deepEqual([erased.keys, erased.rows, erased.rejects], [1, 1, 1]);
    // The source now sends the same person under a new key, and a reject of theirs: neither is kept.
    const rows = [{ ext_id: 'k99999', email: 'P3@Example.test', amount: 1 }, { ext_id: 'k99998', email: 'p3@example.test', amount: 'not a number' }, { ext_id: 'k77777', email: 'new@example.test', amount: 2 }];
    const again = await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(async () => ({ rows, next: null })));
    assert.equal(again.status, 'done');
    const keys = (await wh.rows()).map((r) => r._bf_key);
    assert.ok(!keys.includes('k99999') && keys.includes('k77777'), JSON.stringify(keys));
    const rejects = await wh.query('SELECT row_key FROM "_bf_rejects"');
    assert.deepEqual(rejects, [], 'no reject of the person is kept');
    const kept = await wh.query('SELECT key_hash FROM "_bf_suppressed"');
    assert.ok(!JSON.stringify(kept).includes('example.test'), 'a hash, never the value');
});

test('a reject of a person\'s row that never loaded is found by the person: its row\'s subject values go with it as a keyed hash', async () => {
    await wh.open();
    const rows = [{ ext_id: 'k1', email: 'Sanne@Example.test', amount: 'not a number' }, { ext_id: 'k2', email: 'other@example.test', amount: 'bad too' }];
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows, next: null })))).status, 'done');
    assert.equal((await wh.query('SELECT row_key FROM "_bf_rejects"')).length, 2);
    const stored = JSON.stringify(await wh.query('SELECT * FROM "_bf_rejects"'));
    assert.ok(!stored.includes('Sanne') && !stored.toLowerCase().includes('sanne@'), 'no subject value is stored with a reject');
    const deps = { getModel: async () => wh.model, transaction: wh.transaction, afterErase: async () => {}, audit: async () => {} };
    const erased = await eraseFromTable(wh.app, wh.raw.id, { subject: 'sanne@example.test' }, wh.owner, deps);
    assert.deepEqual([erased.rows, erased.rejects], [0, 1]);
    assert.deepEqual((await wh.query('SELECT row_key FROM "_bf_rejects"')).map((r) => r.row_key), ['k2']);
});

test('the hash an erased person is kept by is keyed with the server\'s key, not a plain hash of a guessable value', () => {
    const { createHash } = require('node:crypto');
    const { subjectSuppressHash } = require('./rawRows.mts');
    const plain = createHash('sha256').update(`subject\u0000tbl_raw001\u0000sanne@example.test`).digest('hex');
    assert.notEqual(subjectSuppressHash('tbl_raw001', 'Sanne@Example.test'), plain);
    assert.equal(subjectSuppressHash('tbl_raw001', ' sanne@example.test '), subjectSuppressHash('tbl_raw001', 'SANNE@example.test'), 'the same person, by the rule of subjectMatch');
});

test('an unknown failure of a load is logged by its kind, never by its text', async () => {
    await wh.open();
    const log = require('../../telemetry/log');
    const warn = log.warn;
    const lines = [];
    log.warn = (...a) => { lines.push(a.join(' ')); };
    try {
        const answer = await runLoadJob(wh.job('9'), wh.ctx(), wh.loadDeps(async () => { throw new TypeError('the row of Sanne de Vries broke'); }));
        assert.equal(answer.errorCode, 'load_failed');
    } finally {
        log.warn = warn;
    }
    assert.ok(lines.some((l) => l.includes('TypeError')), JSON.stringify(lines));
    assert.ok(!JSON.stringify(lines).includes('Sanne'), JSON.stringify(lines));
});

test('a reject keeps the key, the field and the cell text, and no other value of the row', async () => {
    await wh.open();
    const rows = [sourceRow(1), { ...sourceRow(2), amount: 'not a number' }, { ...sourceRow(3), ext_id: '' }];
    const answer = await runLoadJob(wh.job('3'), wh.ctx(), wh.loadDeps(async () => ({ rows, next: null })));
    assert.deepEqual([answer.status, answer.inserted, answer.rejected], ['done', 1, 2]);
    const rejects = await wh.query('SELECT * FROM "_bf_rejects" ORDER BY row_key DESC');
    assert.deepEqual(rejects.map((r) => [r.row_key, r.field, r.cell_text]), [['k00002', 'amount', 'not a number'], ['', 'ext_id', '']]);
    assert.ok(!JSON.stringify(rejects).includes('@example.test'), 'no other field of the row');
});

test('a source without the key column fails the run with key_missing', async () => {
    await wh.open();
    const answer = await runLoadJob(wh.job('4'), wh.ctx(), wh.loadDeps(async () => ({ rows: [{ email: 'x@example.test' }], next: null })));
    assert.deepEqual([answer.status, answer.errorCode], ['failed', 'key_missing']);
});

test('a failed run keeps the code and a sentence of ours, never what the source sent back in its error', async () => {
    await wh.open();
    const throwing = (status, code, message) => async () => { throw Object.assign(new Error(message), { status, code }); };
    const upstream = await runLoadJob(wh.job('6'), wh.ctx(), wh.loadDeps(throwing(502, 'connector_failed', 'connector fetch failed (502): {"email":"p3@example.test"}')));
    assert.deepEqual([upstream.status, upstream.errorCode, upstream.error], ['failed', 'connector_failed', 'connector fetch failed (502)']);
    const file = await runLoadJob(wh.job('7'), wh.ctx(), wh.loadDeps(throwing(422, 'spreadsheet_rejected', 'Sheet1: cell B4 "Sanne de Vries" could not be read')));
    assert.equal(file.errorCode, 'spreadsheet_rejected');
    assert.doesNotMatch(file.error, /Sanne|B4/);
    assert.ok(file.error.length > 0, 'a sentence the screen can show');
});

test('a load past the row quota stops with a sentence that names the env value; the chunks before it stay', async () => {
    await withEnv({ STUDIO_WH_CHUNK_ROWS: '40', STUDIO_WH_MAX_ROWS_PER_TABLE: '150' }, async () => {
        await wh.open();
        const answer = await runLoadJob(wh.job('5'), wh.ctx(), wh.loadDeps(wh.pagedSource(3, 100)));
        assert.deepEqual([answer.status, answer.errorCode], ['failed', 'warehouse_quota_exceeded']);
        assert.match(answer.error, /STUDIO_WH_MAX_ROWS_PER_TABLE/);
        assert.equal((await wh.rows()).length, 140, 'the first page and one chunk of the second; the chunk past the cap rolled back whole');
    });
});

test('a source that asks to wait puts the run back in the queue', async () => {
    await wh.open();
    const busy = Object.assign(new Error('busy'), { status: 429, retryAfterMs: 30_000 });
    const answer = await runLoadJob(wh.job('6'), wh.ctx(), wh.loadDeps(async () => { throw busy; }));
    assert.deepEqual(answer, { requeue: true, delayMs: 30_000, errorCode: 'source_busy', error: 'The source asked to wait; the load goes on later.' });
});

test('a REST source paged by offset loads every row through the connector reader, and maxPages stops it early', async (t) => {
    const TOTAL = 12_000;
    const asked = [];
    /** An API that answers `limit` rows from `offset`, through the placeholders the reader fills. */
    const api = async (_connector, { params }) => {
        asked.push(params);
        const from = Number(params.offset);
        const n = Math.max(0, Math.min(Number(params.limit), TOTAL - from));
        return { rows: Array.from({ length: n }, (_x, i) => sourceRow(from + i)) };
    };
    const base = wh.model;
    const paged = (extra = {}) => {
        const load = { ...wh.source.load, paging: { kind: 'offset', param: 'offset', limitParam: 'limit', pageSize: 1000, ...extra } };
        wh.model = { ...base, connectors: [{ ...wh.source, load }] };
        return load;
    };
    const deps = (load) => ({ ...wh.loadDeps(null), reader: (c, a) => connectorReader(c, a, load, api) });
    t.after(() => { wh.model = base; });
    await wh.open();
    const answer = await runLoadJob(wh.job('7'), wh.ctx(), deps(paged()));
    assert.equal(answer.status, 'done');
    assert.equal(answer.inserted, TOTAL);
    assert.equal((await wh.query('SELECT count(*)::int AS n FROM "contacts_raw"'))[0].n, TOTAL);
    assert.deepEqual(asked.slice(0, 2), [{ limit: 1000, offset: 0 }, { limit: 1000, offset: 1000 }]);
    assert.equal(asked.length, 13, 'twelve full pages, then the empty one that ends the run');

    await wh.open();
    asked.length = 0;
    const capped = await runLoadJob(wh.job('8'), wh.ctx(), deps(paged({ maxPages: 5 })));
    assert.deepEqual([capped.status, capped.inserted, capped.truncated], ['done', 5000, true], 'maxPages cuts the run short, and says so');
    assert.equal(asked.length, 5);
    asked.length = 0;
    const carried = await runLoadJob(wh.job('9'), wh.ctx(), deps(paged({ maxPages: 5 })));
    assert.deepEqual([carried.inserted, carried.truncated], [5000, true]);
    assert.equal(asked[0].offset, 5000, 'the next run goes on from the page after');
    const last = await runLoadJob(wh.job('10'), wh.ctx(), deps(paged({ maxPages: 5 })));
    assert.deepEqual([last.inserted, last.truncated], [2000, undefined], 'the run that reads the last page is not truncated');
    assert.equal((await wh.query('SELECT count(*)::int AS n FROM "contacts_raw"'))[0].n, TOTAL);
});

test('an incremental run keeps where it started: a resume asks for the same rows, and a failed run leaves the cursor of the last good one', async (t) => {
    const base = wh.model;
    const load = { ...wh.source.load, strategy: 'incremental', cursor: { field: 'amount', kind: 'number' } };
    wh.model = { ...base, connectors: [{ ...wh.source, load }] };
    t.after(() => { wh.model = base; });
    const asked = [];
    /** Three pages of ten rows; `bump` moves the amounts (the cursor), `failOn` breaks a page for good. */
    const source = (bump, failOn = null) => async (page, since) => {
        asked.push(since);
        if (failOn !== null && Number(page ?? 0) === failOn) throw new Error('the source broke');
        return wh.pagedSource(3, 10, bump)(page);
    };
    const cursor = async () => (await wh.query('SELECT cursor FROM "_bf_load_state"'))[0].cursor;
    await wh.open();
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(source(0)))).status, 'done');
    assert.equal(await cursor(), '29');

    asked.length = 0;
    const killed = await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(source(100), wh.guard({ crashAt: 2 })));
    assert.equal(killed.status, 'failed');
    const resumed = await runLoadJob(wh.job('2', { attempt: 2, counts: wh.beats.at(-1) }), wh.ctx(), wh.loadDeps(source(100)));
    assert.equal(resumed.status, 'done');
    assert.deepEqual(asked, ['29', '29', '29', '29'], 'the resumed run asks from the same cursor as the first attempt');
    assert.equal(await cursor(), '129');

    asked.length = 0;
    const broken = await runLoadJob(wh.job('3'), wh.ctx(), wh.loadDeps(source(200, 1)));
    assert.deepEqual([broken.status, broken.errorCode], ['failed', 'load_failed']);
    assert.equal(await cursor(), '129', 'a run that fails for good leaves the cursor of the last finished run');
    asked.length = 0;
    assert.equal((await runLoadJob(wh.job('4'), wh.ctx(), wh.loadDeps(source(200)))).status, 'done');
    assert.equal(asked[0], '129', 'so the next run reads from there, not from the start');
});

test('THE PHASE GATE on a real schema: after a load, a reconcile cut short and an erase, every warehouse table is a registered copy', async (t) => {
    const { phaseGateFindings } = require('./erase.mts');
    const base = wh.model;
    wh.model = { ...base, connectors: [{ ...wh.source, load: { ...wh.source.load, deletes: 'reconcile' } }] };
    t.after(() => { wh.model = base; });
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(3, 10)));
    wh.live = ['2'];
    await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(wh.pagedSource(3, 10), wh.guard({ crashAt: 2 })));
    await eraseFromTable(wh.app, wh.raw.id, { keys: ['k00001'] }, wh.owner, {
        getModel: async () => wh.model, transaction: wh.transaction, afterErase: async () => {}, audit: async () => {},
    });
    const tables = await wh.schemaTables();
    for (const name of ['contacts_raw', '_bf_load_state', '_bf_rejects', '_bf_suppressed', '_bf_seen_2']) assert.ok(tables.includes(name), `${name} is in the schema`);
    // Every later writer of a warehouse table adds its run above, so its tables are in this list.
    assert.deepEqual(phaseGateFindings(tables, wh.model), []);
});
