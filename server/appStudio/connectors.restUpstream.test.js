/**
 * A REST connector whose source throttles or is down (connectors/runners.js): a 429 is
 * `rate_limited`, a 502/503/504 `upstream_unavailable`, both with the source's Retry-After (seconds
 * or a date) as `retryAfterMs`; anything else stays `connector_failed`. And the row cap the caller
 * sets: a viewer's read is cut at it and says so (`truncated`), a sync reads past it.
 *
 * Run: cd server && node --test appStudio/connectors.restUpstream.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const connectors = require('./connectors');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const rest = { id: 'conn_rest01', kind: 'rest', url: 'https://api.example.com/items', rowsPath: 'items' };
const failing = (status, retryAfter = null) => ({
    ok: false, status,
    headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? retryAfter : null) },
    text: async () => 'busy',
});
const ok = (items) => { const text = JSON.stringify({ items }); return { ok: true, status: 200, text: async () => text }; };
const run = (resp, opts = {}) => connectors.runConnector(rest, { app, params: {}, ...opts, _deps: { safeFetch: async () => resp } });

test('a 429 is rate_limited, with the seconds the source asked for', async () => {
    await assert.rejects(run(failing(429, '120')), (e) => e.status === 429 && e.code === 'rate_limited' && e.retryAfterMs === 120_000);
});

test('a 503 with a date is upstream_unavailable, with the time until that date', async () => {
    const at = new Date(Date.now() + 90_000).toUTCString();
    await assert.rejects(run(failing(503, at)), (e) => e.status === 503 && e.code === 'upstream_unavailable' && e.retryAfterMs > 80_000 && e.retryAfterMs <= 90_000);
});

test('a 502 or 504 without Retry-After is upstream_unavailable without a wait', async () => {
    for (const status of [502, 504]) {
        await assert.rejects(run(failing(status)), (e) => e.status === 503 && e.code === 'upstream_unavailable' && e.retryAfterMs === undefined);
    }
});

test('any other failure stays connector_failed', async () => {
    await assert.rejects(run(failing(500, '30')), (e) => e.status === 502 && e.code === 'connector_failed' && e.retryAfterMs === undefined);
    await assert.rejects(run(failing(404)), (e) => e.code === 'connector_failed');
});

test('the caller\'s row cap: a read cut at it says so; a sync reads past it', async () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ id: i }));
    const cut = await run(ok(items), { rowCap: 3 });
    assert.equal(cut.rows.length, 3);
    assert.equal(cut.truncated, true);
    const whole = await run(ok(items), { rowCap: Infinity });
    assert.equal(whole.rows.length, 7);
    assert.ok(!whole.truncated);
});

test('a sync cut by the connector\'s own maxRows keeps the oldest rows and says where the rest start', async () => {
    const stamp = (m) => new Date(Date.UTC(2026, 11, 1, 0, m)).toISOString();
    // Newest first, as many sources answer.
    const items = Array.from({ length: 6 }, (_, i) => ({ id: i, at: stamp(10 - i) }));
    const capped = { ...rest, maxRows: 4 };
    const sync = await connectors.runConnector(capped, {
        app, params: {}, rowCap: Infinity, order: { field: 'at', after: null }, _deps: { safeFetch: async () => ok(items) },
    });
    assert.deepEqual(sync.rows.map((r) => r.at), [stamp(5), stamp(6), stamp(7), stamp(8)]);
    assert.equal(sync.truncated, true);
    assert.equal(sync.droppedFrom, stamp(9));
    // The rows at or below the sync's watermark go before the cut, and are counted.
    const later = await connectors.runConnector(capped, {
        app, params: {}, rowCap: Infinity, order: { field: 'at', after: stamp(6) }, _deps: { safeFetch: async () => ok(items) },
    });
    assert.deepEqual(later.rows.map((r) => r.at), [stamp(10), stamp(9), stamp(8), stamp(7)]);
    assert.ok(!later.truncated);
    assert.equal(later.skipped, 2);
    // A viewer's read (no order) keeps the source order.
    const viewer = await connectors.runConnector(capped, { app, params: {}, _deps: { safeFetch: async () => ok(items) } });
    assert.deepEqual(viewer.rows.map((r) => r.id), [0, 1, 2, 3]);
    assert.ok(!('droppedFrom' in viewer));
});
