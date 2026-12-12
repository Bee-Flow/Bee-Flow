'use strict';
/**
 * The error counter of code components (errorCounter.mts): counts per component, build and class
 * inside a window, never a message, bounded.
 *
 * Run: cd server && node --test appStudio/code/errorCounter.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeCodeErrorCounter, codeErrorCounter } = require('./errorCounter.mts');

const B1 = 'sha256:b1';

test('errors count per component, build and class, most first, inside the window', () => {
    const c = makeCodeErrorCounter({ windowMs: 1000, bucketMs: 1 });
    for (let i = 0; i < 3; i += 1) c.record({ appId: 'app_a', buildId: B1, component: 'OrderTimeline', kind: 'render' }, 100 + i);
    c.record({ appId: 'app_a', buildId: B1, component: 'Chart', kind: 'too_large' }, 200);
    c.record({ appId: 'app_b', buildId: B1, component: 'OrderTimeline', kind: 'render' }, 200);
    assert.deepEqual(c.counts('app_a', 500), [
        { component: 'OrderTimeline', buildId: B1, kind: 'render', count: 3 },
        { component: 'Chart', buildId: B1, kind: 'too_large', count: 1 },
    ]);
    assert.deepEqual(c.counts('app_a', 1150), [{ component: 'Chart', buildId: B1, kind: 'too_large', count: 1 }], 'older errors leave the window');
    assert.deepEqual(c.counts('app_a', 5000), []);
});

test('kept per minute over a long window: a range [from, until) counts only its own minutes, and one person once a minute', () => {
    const MIN = 60_000;
    const c = makeCodeErrorCounter({ windowMs: 48 * 60 * MIN, startedAt: 0 });
    const e = { appId: 'app_a', buildId: B1, component: 'OrderTimeline', kind: 'render' };
    for (let i = 0; i < 10; i += 1) c.record(e, 10 * MIN + i);
    c.record(e, 30 * 60 * MIN);
    c.record({ ...e, reporter: 'r1' }, 30 * 60 * MIN + 1);
    c.record({ ...e, reporter: 'r1' }, 30 * 60 * MIN + 2);
    c.record({ ...e, reporter: 'r2' }, 30 * 60 * MIN + 3);
    const at = 31 * 60 * MIN;
    assert.equal(c.counts('app_a', at)[0].count, 13, 'still there after 30 hours');
    assert.equal(c.counts('app_a', at, 0, 20 * MIN)[0].count, 10);
    assert.equal(c.counts('app_a', at, 20 * MIN)[0].count, 3, 'r1 counted once in its minute');
    assert.equal(c.startedAt, 0);
});

test('only a known class and a component name count: no free text gets in', () => {
    const c = makeCodeErrorCounter();
    assert.equal(c.record({ appId: 'app_a', buildId: null, component: 'OrderTimeline', kind: 'TypeError: x of undefined' }), false);
    assert.equal(c.record({ appId: 'app_a', buildId: null, component: 'name with spaces and data', kind: 'render' }), false);
    assert.equal(c.record({ appId: 'app_a', buildId: null, component: 'OrderTimeline', kind: 'call' }), true);
    assert.equal(c.counts('app_a').length, 1);
});

test('bounded: the least recently used key goes first', () => {
    const c = makeCodeErrorCounter({ maxKeys: 2 });
    c.record({ appId: 'app_a', buildId: null, component: 'A', kind: 'load' }, 1);
    c.record({ appId: 'app_a', buildId: null, component: 'B', kind: 'load' }, 2);
    c.record({ appId: 'app_a', buildId: null, component: 'A', kind: 'load' }, 3);
    c.record({ appId: 'app_a', buildId: null, component: 'C', kind: 'load' }, 4);
    assert.deepEqual(c.counts('app_a', 5).map((x) => x.component).sort(), ['A', 'C']);
    assert.equal(codeErrorCounter(), codeErrorCounter(), 'one counter per process');
});
