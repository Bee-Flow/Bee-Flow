'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { collectOffsetPages } = require('./collectOffsetPages.mts');

function page(offset, total, size = 1) {
    const count = Math.min(total - offset, size);
    const items = Array.from({ length: count }, (_, n) => ({ id: n + offset }));
    const hasMore = offset + count < total;
    return { items, offset, total, count, hasMore, nextOffset: hasMore ? offset + count : null };
}

test('collects contiguous size-limited pages through the collection limit, without page warnings', async () => {
    for (const total of [0, 100, 1000, 10000]) {
        const { output } = await collectOffsetPages(async offset => ({
            output: { ...page(offset, total, 83), runId: 'sample', ...(offset + 83 < total ? { truncated: true, message: 'more' } : {}) },
        }), { maxItems: 10000 });
        assert.deepEqual(output, { ...page(0, total, total), runId: 'sample' });
    }
});

test('missing, repeated, inconsistent, truncated and oversized results are never partial successes', async () => {
    for (const bad of [null, {}, ...[
        { items: [], count: 0, truncated: true }, { nextOffset: 1 }, { nextOffset: 3 }, { offset: 0 },
        { count: 2 }, { total: 4 }, { hasMore: false, nextOffset: null }, { items: [{ id: 0 }] },
        { nextOffset: undefined }, { runId: 'different' },
    ].map(fields => ({ ...page(1, 3), ...fields }))]) {
        await assert.rejects(collectOffsetPages(async offset => ({ output: offset ? bad : page(0, 3) }),
            { maxItems: 10 }), /pagination incomplete/);
    }
    const read = async offset => ({ output: page(offset, 10) });
    await assert.rejects(collectOffsetPages(read, { maxItems: 9 }), /collection limit/);
    await assert.rejects(collectOffsetPages(read, { maxItems: 10, maxBytes: 15 }), /size limit/);
    await assert.rejects(collectOffsetPages(read, { maxItems: 10, signal: AbortSignal.abort() }), /cancelled/);
});

test('a later failed page cannot replace real rows with a dry run sample', async () => {
    const sample = { dryRunSynthesised: true, output: {} };
    assert.deepEqual(await collectOffsetPages(async () => sample, { maxItems: 10 }), sample);
    await assert.rejects(collectOffsetPages(async offset => offset ? sample : { output: page(0, 2) },
        { maxItems: 10 }), /later page/);
});
