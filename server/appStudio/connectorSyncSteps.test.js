'use strict';

/**
 * capRun (connectorSyncSteps.js): one run writes at most `cap` rows, says when it left rows over,
 * and never moves the watermark past a row it did not write. The source is played across several
 * runs, with rows changing between them, to show that no update is lost on the way.
 *
 * Run: cd server && node --test appStudio/connectorSyncSteps.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { capRun, syncOrderFor, newerRowsOnly, failureState } = require('./connectorSyncSteps');
const { cutOldestFirst } = require('./connectorWatermark.mts');

const stamp = (minute) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();

/** 2000 source rows, each with its own id and a modified stamp; the source answers newest first. */
function sourceOf(count) {
    const rows = new Map();
    for (let i = 0; i < count; i += 1) rows.set(`r${i}`, { id: `r${i}`, version: 1, modified: stamp(i) });
    return rows;
}

/** What the source answers: every row, newest first (the 'client' tier filters after). */
const answer = (rows) => [...rows.values()].sort((a, b) => (a.modified < b.modified ? 1 : -1)).map((r) => ({ ...r }));

/** One run through the client tier: fetch all, keep the newer ones, cap, write, move the watermark. */
function runOnce(source, table, priorWatermark, cap) {
    const incremental = { field: 'modified' };
    const fresh = newerRowsOnly(answer(source), { incremental, priorWatermark, hasChildren: false, kind: 'rest' });
    const run = capRun(fresh.rows, { cap, field: 'modified', priorWatermark, hasChildren: false });
    for (const row of run.rows) table.set(row.id, { ...row });
    return run;
}

test('2000 source rows with a cap of 500: truncated, the watermark stops below the first row left over', () => {
    const source = sourceOf(2000);
    const run = capRun(answer(source), { cap: 500, field: 'modified', priorWatermark: null, hasChildren: false });
    assert.equal(run.rows.length, 500);
    assert.equal(run.truncated, true);
    const written = run.rows.map((r) => r.modified).sort();
    assert.equal(written[0], stamp(0), 'the oldest rows go first');
    assert.equal(written.at(-1), stamp(499));
    assert.ok(run.watermark < stamp(500), 'the watermark does not pass the first unwritten row');
    assert.equal(run.watermark, stamp(499));
});

test('2000 source rows with a cap of 500, updated between runs: every row and every update arrives', () => {
    const source = sourceOf(2000);
    const table = new Map();
    let watermark = null;
    let runs = 0;
    let truncatedRuns = 0;
    for (;;) {
        runs += 1;
        const run = runOnce(source, table, watermark, 500);
        if (run.truncated) truncatedRuns += 1;
        assert.ok(watermark === null || run.watermark === null || run.watermark >= watermark, 'the watermark never goes back');
        watermark = run.watermark;
        // Between runs the source changes: an old row (already written) and a new row both move on.
        if (runs === 1) {
            source.set('r3', { id: 'r3', version: 2, modified: stamp(3000) });
            source.set('r1999', { id: 'r1999', version: 2, modified: stamp(3001) });
        }
        if (!run.truncated) break;
        assert.ok(runs < 10, 'the runs come to an end');
    }
    assert.equal(truncatedRuns, 4, 'four full runs, then one with the rest');
    assert.equal(table.size, 2000, 'no row is lost');
    for (const [id, row] of source) assert.deepEqual(table.get(id), row, `${id} holds its newest version`);
    assert.equal(watermark, stamp(3001));
});

test('rows without a stamp go first, and a run that leaves one over keeps the watermark it had', () => {
    const rows = [{ id: 'a', modified: stamp(5) }, { id: 'b' }, { id: 'c' }, { id: 'd', modified: stamp(1) }];
    const run = capRun(rows, { cap: 1, field: 'modified', priorWatermark: stamp(0), hasChildren: false });
    assert.deepEqual(run.rows.map((r) => r.id), ['b']);
    assert.equal(run.truncated, true);
    assert.equal(run.watermark, stamp(0));
});

test('rows at the stamp of the first row left over come again next run', () => {
    const rows = [{ id: 'a', modified: stamp(1) }, { id: 'b', modified: stamp(2) }, { id: 'c', modified: stamp(2) }];
    const run = capRun(rows, { cap: 2, field: 'modified', priorWatermark: null, hasChildren: false });
    assert.deepEqual(run.rows.map((r) => r.id), ['a', 'b']);
    assert.equal(run.watermark, stamp(1), 'b shares its stamp with c, which was not written');
});

test('with child tables the source order stays, and the watermark stays below every row left over', () => {
    const rows = [{ modified: stamp(9) }, { modified: stamp(8) }, { modified: stamp(7) }];
    const children = capRun(rows, { cap: 2, field: 'modified', priorWatermark: stamp(1), hasChildren: true });
    assert.deepEqual(children.rows, rows.slice(0, 2), 'the source order, so child positions still point right');
    assert.equal(children.truncated, true);
    assert.equal(children.watermark, stamp(1), 'the row left over (7) is older than every row written');
    const mixed = [{ modified: stamp(2) }, { modified: stamp(9) }, { modified: stamp(5) }, { modified: stamp(3) }];
    const run = capRun(mixed, { cap: 3, field: 'modified', priorWatermark: null, hasChildren: true });
    assert.equal(run.watermark, stamp(2), 'the newest written stamp below the 3 left over');
    const unstamped = capRun([{ modified: stamp(2) }, {}], { cap: 1, field: 'modified', priorWatermark: stamp(1), hasChildren: true });
    assert.equal(unstamped.watermark, stamp(1), 'a row left over without a stamp keeps the watermark');
});

test('a source that left rows out without saying where keeps the watermark; one that says where moves it below them', () => {
    const rows = [{ modified: stamp(9) }, { modified: stamp(8) }, { modified: stamp(7) }];
    const unknown = capRun(rows, { cap: 10, field: 'modified', priorWatermark: stamp(1), hasChildren: false, sourceTruncated: true });
    assert.equal(unknown.rows.length, 3);
    assert.equal(unknown.truncated, true);
    assert.equal(unknown.watermark, stamp(1));
    const known = capRun(rows, { cap: 10, field: 'modified', priorWatermark: stamp(1), hasChildren: false, sourceTruncated: true, sourceDroppedFrom: stamp(9) });
    assert.equal(known.truncated, true);
    assert.equal(known.watermark, stamp(8), 'the row at 9 shares its stamp with the rows left out and comes again');
    const noStamp = capRun(rows, { cap: 10, field: 'modified', priorWatermark: stamp(1), hasChildren: false, sourceTruncated: true, sourceDroppedFrom: null });
    assert.equal(noStamp.watermark, stamp(1));
});

/**
 * A 'request' tier source over several runs: it answers the rows after the since-param, oldest
 * first, and `cut` plays what happens to them before capRun. Returns the runs it took.
 */
function requestTierRuns(count, cap, cut) {
    const source = sourceOf(count);
    const table = new Map();
    let watermark = null;
    let runs = 0;
    for (;;) {
        runs += 1;
        assert.ok(runs <= 10, `the runs come to an end (stuck at watermark ${watermark})`);
        const answered = [...source.values()].filter((r) => !watermark || r.modified > watermark).map((r) => ({ ...r }));
        const run = cut(answered, watermark);
        for (const row of run.rows) table.set(row.id, row);
        assert.ok(watermark === null || run.watermark >= watermark, 'the watermark never goes back');
        watermark = run.watermark;
        if (!run.truncated) break;
    }
    assert.equal(table.size, count, 'every row arrives');
    assert.equal(watermark, stamp(count - 1));
    return runs;
}

test('child tables with an ascending source over the cap: the watermark moves on every run, and every row arrives', () => {
    const runs = requestTierRuns(1200, 500, (rows, priorWatermark) => capRun(rows, { cap: 500, field: 'modified', priorWatermark, hasChildren: true }));
    assert.equal(runs, 3);
});

test('a source the runner cut oldest first (a chain, a REST row limit): the watermark moves on every run', () => {
    const runs = requestTierRuns(800, 500, (rows, priorWatermark) => {
        // Newest first from the source; the runner keeps the oldest 500 and says where the rest start.
        const cut = cutOldestFirst(rows.reverse(), 500, { field: 'modified', after: null });
        return capRun(cut.rows, {
            cap: 500, field: 'modified', priorWatermark, hasChildren: false, sourceTruncated: cut.truncated, sourceDroppedFrom: cut.droppedFrom,
        });
    });
    assert.equal(runs, 2);
});

test('the client tier through a runner cut: the rows already synced go before the cut, so the next run gets the newer ones', () => {
    const source = sourceOf(800);
    const table = new Map();
    let watermark = null;
    for (let runs = 1; ; runs += 1) {
        assert.ok(runs <= 5, 'the runs come to an end');
        const order = syncOrderFor({ incremental: { field: 'modified' }, priorWatermark: watermark, hasChildren: false, kind: 'integration_tool' });
        const cut = cutOldestFirst(answer(source), 500, order);
        const fresh = newerRowsOnly(cut.rows, { incremental: { field: 'modified' }, priorWatermark: watermark, hasChildren: false, kind: 'integration_tool' });
        const run = capRun(fresh.rows, { cap: 500, field: 'modified', priorWatermark: watermark, hasChildren: false, sourceTruncated: cut.truncated, sourceDroppedFrom: cut.droppedFrom });
        for (const row of run.rows) table.set(row.id, row);
        watermark = run.watermark;
        if (!run.truncated) break;
    }
    assert.equal(table.size, 800);
    assert.equal(watermark, stamp(799));
});

test('the sync order: the watermark field, and the prior watermark only where the client tier skips older rows', () => {
    const tier = { incremental: { field: 'modified' }, priorWatermark: stamp(1), hasChildren: false, kind: 'rest' };
    assert.deepEqual(syncOrderFor(tier), { field: 'modified', after: stamp(1) });
    assert.deepEqual(syncOrderFor({ ...tier, incremental: { field: 'modified', param: 'since' } }), { field: 'modified', after: null });
    assert.deepEqual(syncOrderFor({ ...tier, hasChildren: true }), { field: 'modified', after: null });
    assert.equal(syncOrderFor({ ...tier, incremental: null }), null);
});

test('under the cap nothing is truncated and the watermark is the newest stamp', () => {
    const rows = [{ modified: stamp(2) }, { modified: stamp(4) }];
    const run = capRun(rows, { cap: 500, field: 'modified', priorWatermark: stamp(1), hasChildren: false });
    assert.equal(run.truncated, false);
    assert.equal(run.watermark, stamp(4));
    const plain = capRun([{ a: 1 }, { a: 2 }, { a: 3 }], { cap: 2, field: null, priorWatermark: null, hasChildren: false });
    assert.deepEqual(plain, { rows: [{ a: 1 }, { a: 2 }], truncated: true, watermark: null });
});

test('a failure keeps a code of ours and turns any other into sync_failed', () => {
    const rate = failureState({ consecutiveErrors: 2 }, Object.assign(new Error('slow down'), { code: 'rate_limited', retryAfterMs: 30_000 }));
    assert.deepEqual(rate, { consecutiveErrors: 3, retryAfterMs: 30_000, error: 'slow down', code: 'rate_limited' });
    assert.equal(failureState(null, Object.assign(new Error('x'), { code: 'ECONNRESET' })).code, 'sync_failed');
    assert.equal(failureState(null, 'plain').code, 'sync_failed');
});
