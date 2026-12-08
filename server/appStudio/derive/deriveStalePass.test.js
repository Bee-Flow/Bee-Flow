'use strict';

/**
 * The stale pass (deriveStalePass.mts) with its seams faked: which marks start a job, which wait,
 * and which are dropped.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveStalePass.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { staleDerivePass } = require('./deriveStalePass.mts');

const RULES = [{ id: 'dr_speeds1', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] }];
const TABLE = { id: 'tbl_sp1', key: 'products', fields: [], derive: RULES };
const APPS = { 'app-1': { id: 'app-1', userId: 'u-1' } };
const NOW = Date.parse('2026-12-08T12:00:00.000Z');

function harness({ marks, latest = {}, start }) {
    const cleared = [];
    const started = [];
    const deps = {
        jobs: {
            listStale: async (limit) => marks.slice(0, limit),
            clearStale: async (appId, tableId, upTo) => { cleared.push([appId, tableId, upTo]); },
            latest: async (_appId, tableId) => latest[tableId] || null,
        },
        getApp: async (id) => APPS[id] || null,
        getModel: async () => ({ tables: [TABLE, { id: 'tbl_none1', key: 'plain', fields: [] }] }),
        start: start || (async (ctx) => { started.push(ctx.table.id); return { finished: Promise.resolve() }; }),
        now: () => NOW,
    };
    return { deps, cleared, started };
}

const mark = (appId, tableId, markedAt = '2026-12-08T11:00:00.000Z') => ({ appId, tableId, reason: 'sync', markedAt });

test('a marked table with rules gets a job; gone apps, tables and rules lose their mark', async () => {
    const h = harness({ marks: [mark('app-1', 'tbl_sp1'), mark('app-gone', 'tbl_sp1'), mark('app-1', 'tbl_gone'), mark('app-1', 'tbl_none1')] });
    const out = await staleDerivePass(h.deps);
    assert.deepEqual(out, { marks: 4, started: 1, skipped: 0, dropped: 3 });
    assert.deepEqual(h.started, ['tbl_sp1']);
    assert.deepEqual(h.cleared.map((c) => c.slice(0, 2)), [['app-gone', 'tbl_sp1'], ['app-1', 'tbl_gone'], ['app-1', 'tbl_none1']]);
});

test('a running job, a busy answer and a recent failure keep the mark for a later pass', async () => {
    const busy = Object.assign(new Error('busy'), { status: 409, code: 'derive_busy' });
    const running = harness({ marks: [mark('app-1', 'tbl_sp1')], latest: { tbl_sp1: { status: 'running', startedAt: '2026-12-08T11:30:00.000Z', endedAt: null } } });
    assert.deepEqual(await staleDerivePass(running.deps), { marks: 1, started: 0, skipped: 1, dropped: 0 });

    const raced = harness({ marks: [mark('app-1', 'tbl_sp1')], start: async () => { throw busy; } });
    assert.deepEqual(await staleDerivePass(raced.deps), { marks: 1, started: 0, skipped: 1, dropped: 0 });
    assert.deepEqual(raced.cleared, []);

    const failed = { status: 'failed', startedAt: '2026-12-08T11:40:00.000Z', endedAt: '2026-12-08T11:45:00.000Z' };
    const recent = harness({ marks: [mark('app-1', 'tbl_sp1')], latest: { tbl_sp1: failed } });
    assert.deepEqual(await staleDerivePass(recent.deps), { marks: 1, started: 0, skipped: 1, dropped: 0 });

    const old = harness({ marks: [mark('app-1', 'tbl_sp1', '2026-12-08T08:00:00.000Z')], latest: { tbl_sp1: { ...failed, endedAt: '2026-12-08T09:00:00.000Z' } } });
    assert.deepEqual(await staleDerivePass(old.deps), { marks: 1, started: 1, skipped: 0, dropped: 0 }, 'an hour after the failure it is tried again');

    const before = harness({ marks: [mark('app-1', 'tbl_sp1')], latest: { tbl_sp1: { ...failed, endedAt: '2026-12-08T10:00:00.000Z' } } });
    assert.equal((await staleDerivePass(before.deps)).started, 1, 'a failure before the mark does not hold a new mark back');
});

test('rules the job refuses drop the mark; any other failure is logged and keeps it', async () => {
    const refused = harness({ marks: [mark('app-1', 'tbl_sp1')], start: async () => { throw Object.assign(new Error('no rules'), { status: 409, code: 'no_derive_rules' }); } });
    assert.deepEqual(await staleDerivePass(refused.deps), { marks: 1, started: 0, skipped: 0, dropped: 1 });
    const broken = harness({ marks: [mark('app-1', 'tbl_sp1')], start: async () => { throw new Error('database away'); } });
    assert.deepEqual(await staleDerivePass(broken.deps), { marks: 1, started: 0, skipped: 1, dropped: 0 });
    assert.deepEqual(broken.cleared, []);
});

test('at most STUDIO_DERIVE_STALE_TABLES_PER_PASS marks per pass', async () => {
    const before = process.env.STUDIO_DERIVE_STALE_TABLES_PER_PASS;
    process.env.STUDIO_DERIVE_STALE_TABLES_PER_PASS = '1';
    try {
        const h = harness({ marks: [mark('app-1', 'tbl_sp1'), mark('app-1', 'tbl_sp1')] });
        assert.equal((await staleDerivePass(h.deps)).marks, 1);
    } finally {
        if (before === undefined) delete process.env.STUDIO_DERIVE_STALE_TABLES_PER_PASS;
        else process.env.STUDIO_DERIVE_STALE_TABLES_PER_PASS = before;
    }
});
