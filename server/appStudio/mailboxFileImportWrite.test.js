/**
 * One file of a mailbox import into a real table (mailboxFileImportWrite.mts), on both engines
 * (SQLite in memory and Postgres through PGlite), through the real create path, the real upsert
 * and the real reader. The import log and row ledger are an in-memory stand-in.
 *
 * What it pins: a file past the spreadsheet mirror's 10,000 rows lands whole, in batches; with a
 * key the same file twice leaves no duplicate and changes nothing the second time; a failed batch
 * takes back every row the file added; rows missing from a new file are removed only when they
 * were added by this import and only after a complete read; the limits name their numbers; and no
 * record trigger fires.
 *
 * Run: cd server && node --test appStudio/mailboxFileImportWrite.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, useEngineAsAppStore } = require('../testUtils/linkedEngines.testkit');
const { standInOutbox } = require('../testUtils/recordOutboxStandIn.testkit');
const { validateDataModel } = require('./dataModel');
const { writeRecordBatch } = require('./actionExecutor/records');
const { importFile, dryRunCounts, WRITE_BATCH } = require('./mailboxFileImportWrite.mts');
const { HEARTBEAT_MS } = require('./mailboxFileImportAttempt.mts');
const { readerFor } = require('./mailboxFileImportRead.mts');

const app = { id: 'app-imp', userId: 'owner-1', organizationId: 'org-1' };
const PRICES = {
    id: 'tbl_lst00001', key: 'price_list', name: 'Price list',
    fields: [
        { id: 'fld_lstcode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_lstsupp1', key: 'supplier', name: 'Supplier', type: 'text' },
        { id: 'fld_lstpric1', key: 'price', name: 'Price', type: 'number' },
        { id: 'fld_lstnote1', key: 'note', name: 'Note', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [PRICES] };
const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'on_list', config: { tableId: PRICES.id, on: ['create', 'update', 'delete'] } }]);
const CAPS = { maxInflated: 0 };

const closers = [];
let engines;
test.after(async () => { outbox.restore(); for (const close of closers) await close(); });

test('(setup) the model on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

/**
 * The import log and row ledger, in memory, with the store's ledger rules (mailFileImports.mts,
 * whose own test pins them on Postgres): a row carries the attempt that is writing it and the file;
 * every attempt but the current one counts as no longer running.
 */
function memoryLog() {
    const ledger = new Map();
    const log = {
        started: [], progressed: [],
        start: async (_a, _c, _o, e) => { log.started.push(e); return `entry-${log.started.length}`; },
        progress: async (id, rows) => { log.progressed.push([id, rows]); },
        addRows: async (_a, _c, tableId, ids, tag = null) => { for (const id of ids) ledger.set(id, { tableId, attempt: tag?.attempt ?? null, fileRef: tag?.fileRef ?? null }); },
        rowIds: async (_a, _c, tableId) => [...ledger].filter(([, r]) => r.tableId === tableId).map(([id]) => id),
        dropRows: async (_a, _c, ids) => { for (const id of ids) ledger.delete(id); },
        earlierAttemptRows: async (_a, _c, fileRef, attempt) => [...ledger].filter(([, r]) => r.fileRef === fileRef && r.attempt && r.attempt !== attempt).map(([id]) => id),
        settleAttempts: async (_a, _c, fileRef, keep) => {
            for (const [id, r] of [...ledger]) {
                if (r.fileRef !== fileRef || !r.attempt) continue;
                if (keep) ledger.set(id, { tableId: r.tableId, attempt: null, fileRef: null }); else ledger.delete(id);
            }
        },
        ledger,
    };
    return log;
}

const csv = (lines) => Buffer.from(['Code;Supplier;Price', ...lines].join('\n'));
const priceLines = (n, price = (i) => i % 100) => Array.from({ length: n }, (_, i) => `${String(i).padStart(8, '0')};North;${price(i)}`);

function target(fi = {}) {
    return { app, model: MODEL, connectorId: 'conn_list01', table: PRICES, fi: { tableId: PRICES.id, ...fi }, file: 'list.csv', ref: { messageId: 'm-1', attachmentId: 'att-1', threadKey: null, size: 100, format: 'csv' } };
}

/** The seams of a run; the heartbeat's clock stands still (progress every ten batches) unless a test moves it. */
function deps(log, extra = {}) {
    return { writeRecordBatch, importLog: log, tableRoom: async () => ({ rows: 0, cap: 0 }), now: () => 0, ...extra };
}

async function onBoth(fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "price_list"', []);
        outbox.install();
        const restore = useEngineAsAppStore(engine);
        try { await fn(engine); } finally { restore(); }
    }
}

const run = (buffer, fi, d, maxRows = 0) => importFile(readerFor(buffer, 'csv', target(fi).fi, CAPS), target(fi), { maxRows, deps: d });
const count = async (engine) => Number((await engine.all('SELECT COUNT(*) AS n FROM "price_list"', []))[0].n);

test('a file far past the mirror\'s 10,000 rows lands whole, in batches, with its progress logged', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        let calls = 0;
        const counting = (...a) => { calls += 1; return writeRecordBatch(...a); };
        const done = await run(csv(priceLines(12_000)), {}, deps(log, { writeRecordBatch: counting }));
        assert.equal(await count(engine), 12_000, engine.dialect);
        assert.equal(calls, Math.ceil(12_000 / WRITE_BATCH));
        assert.deepEqual([done.counts.total, done.counts.inserted, done.entryId], [12_000, 12_000, 'entry-1']);
        assert.deepEqual(log.progressed.at(-1), ['entry-1', 10_000]);
        assert.equal(outbox.recorded.length, 0, 'no record trigger fires for an import');
    });
});

/** A clock that moves `step` ms on every write, as slow batches would. */
function slowWrites(step) {
    let at = 1_000_000;
    return {
        now: () => at,
        writeRecordBatch: (...a) => { at += step; return writeRecordBatch(...a); },
    };
}

test('the attempt beats on time with few batches: a write slower than the heartbeat writes progress after every batch', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        await run(csv(priceLines(3000)), {}, deps(log, slowWrites(HEARTBEAT_MS + 1)));
        assert.deepEqual(log.progressed, [['entry-1', 1000], ['entry-1', 2000], ['entry-1', 3000]], engine.dialect);
    });
});

test('fast batches beat only every ten batches, and a beat is never later than the heartbeat', async () => {
    await onBoth(async () => {
        const quick = memoryLog();
        await run(csv(priceLines(3000)), {}, deps(quick, slowWrites(1000)));
        assert.deepEqual(quick.progressed, [], 'three quick batches: the entry\'s start is fresh enough');
        const steady = memoryLog();
        await run(csv(priceLines(5000)), {}, deps(steady, slowWrites(Math.ceil(HEARTBEAT_MS / 2))));
        assert.deepEqual(steady.progressed, [['entry-1', 2000], ['entry-1', 4000]], 'every second batch, as each takes half a heartbeat');
    });
});

test('the claim on the sync is kept with the attempt: when its entry is written and at every beat', async () => {
    await onBoth(async (engine) => {
        const slow = memoryLog();
        let kept = 0;
        const keepClaim = async () => { kept += 1; };
        await run(csv(priceLines(3000)), {}, deps(slow, { ...slowWrites(HEARTBEAT_MS + 1), keepClaim }));
        assert.equal(slow.progressed.length, 3, engine.dialect);
        assert.equal(kept, 1 + 3, 'the entry\'s start, then each of its beats');
        kept = 0;
        await run(csv(priceLines(3000)), {}, deps(memoryLog(), { ...slowWrites(1000), keepClaim }));
        assert.equal(kept, 1, 'three quick batches: the start is fresh enough for both');
    });
});

test('with a key the same file twice leaves one row per key, and the second import changes nothing', async () => {
    await onBoth(async (engine) => {
        const file = csv(priceLines(2500));
        const first = await run(file, { matchOn: ['code'] }, deps(memoryLog()));
        const before = await engine.all('SELECT id, updated_at FROM "price_list" ORDER BY code', []);
        const second = await run(file, { matchOn: ['code'] }, deps(memoryLog()));
        assert.deepEqual([first.counts.inserted, second.counts.inserted, second.counts.updated, second.counts.unchanged], [2500, 0, 0, 2500], engine.dialect);
        assert.deepEqual(await engine.all('SELECT id, updated_at FROM "price_list" ORDER BY code', []), before, 'no row rewritten');
    });
});

test('changed rows are updated, a new key added, a repeated key folded and an empty key skipped', async () => {
    await onBoth(async (engine) => {
        await run(csv(['A;North;1', 'B;North;2']), { matchOn: ['code'] }, deps(memoryLog()));
        await engine.run('UPDATE "price_list" SET note = ? WHERE code = ?', ['typed by hand', 'A']);
        const done = await run(csv(['A;North;5', 'B;North;2', 'C;North;3', 'C;North;4', ';North;9']), { matchOn: ['code'] }, deps(memoryLog()));
        assert.deepEqual(done.counts, { total: 5, inserted: 1, updated: 1, unchanged: 1, removed: 0, folded: 1, emptyKeys: 1, deriveErrors: 0 }, engine.dialect);
        const rows = await engine.all('SELECT code, price, note FROM "price_list" ORDER BY code', []);
        assert.deepEqual(rows.map((r) => [r.code, Number(r.price), r.note]), [['A', 5, 'typed by hand'], ['B', 2, null], ['C', 4, null]]);
    });
});

test('the key gets its lookup index, and an import without a key drops it again', async () => {
    await onBoth(async (engine) => {
        const indexes = async () => (engine.dialect === 'pg'
            ? await engine.all("SELECT indexname AS name FROM pg_indexes WHERE tablename = 'price_list'", [])
            : await engine.all("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'price_list'", []))
            .map((r) => r.name).filter((n) => n.startsWith('bfkey_'));
        await run(csv(['A;North;1']), { matchOn: ['code'] }, deps(memoryLog()));
        assert.equal((await indexes()).length, 1, engine.dialect);
        await run(csv(['B;North;1']), {}, deps(memoryLog()));
        assert.deepEqual(await indexes(), []);
    });
});

test('a composite key matches on every one of its fields', async () => {
    await onBoth(async (engine) => {
        const fi = { matchOn: ['code', 'supplier'] };
        await run(csv(['A;North;1', 'A;South;2']), fi, deps(memoryLog()));
        const done = await run(csv(['A;South;3', 'A;East;4']), fi, deps(memoryLog()));
        assert.deepEqual([done.counts.inserted, done.counts.updated], [1, 1], engine.dialect);
        assert.equal(await count(engine), 3);
    });
});

test('a file without the column rows are matched on is refused before anything is written', async () => {
    await onBoth(async (engine) => {
        await assert.rejects(run(Buffer.from('Supplier;Price\nNorth;1\n'), { matchOn: ['code'] }, deps(memoryLog())),
            (e) => e.code === 'key_column_missing' && /"Code"/.test(e.message));
        assert.equal(await count(engine), 0);
    });
});

test('a batch that fails takes back every row the file added', async () => {
    await onBoth(async (engine) => {
        let calls = 0;
        const failing = (...a) => { calls += 1; if (calls === 3) throw Object.assign(new Error('Table row limit reached'), { status: 409, code: 'quota_exceeded', limit: 2000 }); return writeRecordBatch(...a); };
        await assert.rejects(run(csv(priceLines(4500)), {}, deps(memoryLog(), { writeRecordBatch: failing })), (e) => e.code === 'quota_exceeded');
        assert.equal(await count(engine), 0, `${engine.dialect}: nothing of the file stays`);
    });
});

test('rows missing from a new file are removed, but only rows this import added, and only after a complete read', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const fi = { matchOn: ['code'], removeMissing: true };
        await run(csv(['A;North;1', 'B;North;2', 'C;North;3']), fi, deps(log));
        await writeRecordBatch(app, MODEL, PRICES, [{ code: 'H', price: 1 }], { viewer: { id: 'owner-1', role: 'owner' } });

        const preview = await dryRunCounts(readerFor(csv(['A;North;1', 'B;North;7']), 'csv', fi, CAPS), target(fi), deps(log));
        assert.deepEqual(preview, { total: 2, inserted: 0, updated: 1, unchanged: 1, removed: 1, folded: 0, emptyKeys: 0, deriveErrors: 0 }, 'the preview counts it first');
        assert.equal(await count(engine), 4, 'the preview writes nothing');

        const failing = async () => { throw Object.assign(new Error('database away'), { status: 503 }); };
        await assert.rejects(run(csv(['A;North;1']), fi, deps(log, { upsertRows: failing })), /database away/);
        assert.equal(await count(engine), 4, 'a failed import removes nothing');

        const done = await run(csv(['A;North;1', 'B;North;7']), fi, deps(log));
        assert.equal(done.counts.removed, 1, engine.dialect);
        assert.deepEqual((await engine.all('SELECT code FROM "price_list" ORDER BY code', [])).map((r) => r.code), ['A', 'B', 'H'], 'the hand-added row stays');
    });
});

test('without a key, "the file is the whole list" replaces the rows of the previous file', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        await run(csv(['A;North;1', 'B;North;2']), { removeMissing: true }, deps(log));
        const done = await run(csv(['C;North;3']), { removeMissing: true }, deps(log));
        assert.deepEqual([done.counts.inserted, done.counts.removed], [1, 2], engine.dialect);
        assert.deepEqual((await engine.all('SELECT code FROM "price_list"', [])).map((r) => r.code), ['C']);
    });
});

test('the limits say both numbers: the import\'s own row cap and the table\'s', async () => {
    await onBoth(async (engine) => {
        await assert.rejects(run(csv(priceLines(30)), {}, deps(memoryLog()), 20),
            (e) => e.code === 'too_many_rows' && e.message.includes('30 rows') && e.message.includes('at most 20'));
        const full = deps(memoryLog(), { tableRoom: async () => ({ rows: 95, cap: 100 }) });
        await assert.rejects(run(csv(priceLines(10)), {}, full),
            (e) => e.code === 'table_full' && e.message.includes('10 rows') && e.message.includes('at most 100') && e.message.includes('95 already'));
        assert.equal(await count(engine), 0);
    });
});

/** A write that stops for good at batch `n` (the server going away), and a take-back that cannot run either. */
function stopAt(n, write = writeRecordBatch) {
    let calls = 0;
    return (...a) => { calls += 1; if (calls === n) throw Object.assign(new Error('connection lost'), { status: 503 }); return write(...a); };
}
const cannotTakeBack = async () => { throw new Error('connection lost'); };
const distinctCodes = async (engine) => Number((await engine.all('SELECT COUNT(DISTINCT code) AS n FROM "price_list"', []))[0].n);

test('an import that stopped part-way and is imported again leaves the file\'s rows exactly once, without a key', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const file = csv(priceLines(4500));
        await assert.rejects(run(file, {}, deps(log, { writeRecordBatch: stopAt(3), deleteRows: cannotTakeBack })),
            (e) => e.status === 503 && e.partial.done === 2000 && e.partial.total === 4500 && e.partial.rolledBack === false && e.entryId === 'entry-1');
        assert.equal(await count(engine), 2000, `${engine.dialect}: the rows of two batches stay, as the entry says`);
        const done = await run(file, {}, deps(log));
        assert.equal(done.counts.inserted, 4500);
        assert.deepEqual([await count(engine), await distinctCodes(engine)], [4500, 4500], 'each row once');
        assert.deepEqual([...log.ledger.values()].filter((r) => r.attempt), [], 'the attempts are settled');
    });
});

test('with a key, an import that stopped part-way is finished by importing it again: matched, not added twice', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const file = csv(priceLines(4500));
        const { upsertRowsByKey } = require('./actionExecutor/upsertByKey.mts');
        const upsertRows = stopAt(3, (a, m, t, rows, o) => upsertRowsByKey(a, m, t, rows, o));
        await assert.rejects(run(file, { matchOn: ['code'] }, deps(log, { upsertRows, deleteRows: cannotTakeBack })), (e) => e.partial.rolledBack === false && e.partial.done === 2000);
        assert.equal(await count(engine), 2000);
        const done = await run(file, { matchOn: ['code'] }, deps(log));
        assert.deepEqual([done.counts.inserted, done.counts.unchanged], [2500, 2000], engine.dialect);
        assert.deepEqual([await count(engine), await distinctCodes(engine)], [4500, 4500]);
    });
});

test('a keyed import holds the table cap exactly: new rows are counted before each batch is written', async () => {
    await onBoth(async (engine) => {
        const room = async () => ({ rows: await count(engine), cap: 1500 });
        const fi = { matchOn: ['code'] };
        const fits = await run(csv(priceLines(1500)), fi, deps(memoryLog(), { tableRoom: room }));
        assert.equal(fits.counts.inserted, 1500, `${engine.dialect}: up to the cap`);
        const again = await run(csv(priceLines(1500, (i) => 1000 + i)), fi, deps(memoryLog(), { tableRoom: room }));
        assert.deepEqual([again.counts.updated, await count(engine)], [1500, 1500], 'updates need no room');
        await assert.rejects(run(csv(priceLines(1501)), fi, deps(memoryLog(), { tableRoom: room })),
            (e) => e.code === 'table_full_new' && e.limit === 1500 && /at most 1,500 rows/.test(e.message));
        assert.equal(await count(engine), 1500, 'one row past the cap adds nothing');
    });
});

test('a row filter writes only the rows it keeps, over every batch, and counts the rows it left out and failed on', async () => {
    // Even rows are TORVEL, odd ones VANTRO; five odd rows hold a price the filter's range() refuses.
    const lines = Array.from({ length: 2500 }, (_, i) => `${String(i).padStart(8, '0')};${i % 2 ? 'VANTRO' : 'TORVEL'};${i % 500 === 7 ? 100_000 : i % 100}`);
    const fi = { rowFilter: 'range(0, row.Price) != null && row.Supplier == "TORVEL" && row["Price"] >= 50' };
    await onBoth(async (engine) => {
        const preview = await dryRunCounts(readerFor(csv(lines), 'csv', target(fi).fi, CAPS), target(fi), deps(memoryLog()));
        assert.deepEqual([preview.total, preview.inserted, preview.filtered, preview.filterErrors], [2500, 625, 1875, 5], engine.dialect);
        const done = await run(csv(lines), fi, deps(memoryLog(), { tableRoom: async () => ({ rows: await count(engine), cap: 1000 }) }));
        assert.equal(await count(engine), 625, `${engine.dialect}: only the kept rows, and the cap is checked on them`);
        assert.equal(Number((await engine.all('SELECT COUNT(*) AS n FROM "price_list" WHERE supplier <> \'TORVEL\' OR price < 50', []))[0].n), 0);
        assert.deepEqual([done.counts.total, done.counts.inserted, done.counts.filtered, done.counts.filterErrors], [2500, 625, 1875, 5]);
        assert.deepEqual(done.counts.filterFailures.map((f) => f.row), [8, 508, 1008, 1508, 2008], 'the row of the file, over the batches');
        assert.match(done.counts.filterFailures[0].reason, /range\(\)/);
    });
});

test('an import without a filter keeps no filter counts', async () => {
    await onBoth(async () => {
        const done = await run(csv(priceLines(3)), {}, deps(memoryLog()));
        assert.equal('filtered' in done.counts, false);
    });
});

test('a filter error prevents reconciliation from deleting rows, in the preview and the import', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const fi = { matchOn: ['code'], removeMissing: true, rowFilter: 'range(0, fields.price) != null' };
        await run(csv(['A;North;12']), fi, deps(log));
        const replacement = csv(['A;North;100000', 'B;North;10']);
        const preview = await dryRunCounts(readerFor(replacement, 'csv', target(fi).fi, CAPS), target(fi), deps(log));
        const done = await run(replacement, fi, deps(log));
        for (const counts of [preview, done.counts]) {
            assert.deepEqual([counts.filterErrors, counts.removed, counts.inserted], [1, 0, 1], engine.dialect);
        }
        assert.deepEqual((await engine.all('SELECT code FROM price_list ORDER BY code', [])).map((row) => row.code), ['A', 'B']);
    });
});

