'use strict';

/**
 * Whether removing a live source asks a reason (liveTable.mts): only where the save's check keeps
 * it. Under the check policy `off`, or for an app published before the check without a baseline,
 * the gate records no reason, so the dialog asks none.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/liveTable.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { checkKeepsReasons, tableWasLive } = require('./liveTable.mts');

const APP = { id: 'a1', organizationId: 'org1', isPublished: true, publishedDefinition: {} };
const state = (o = {}) => ({ policy: null, baselineAt: '2026-01-01T00:00:00Z', preexisting: false, ...o });

test('a reason is asked only where the check keeps it', () => {
    assert.equal(checkKeepsReasons(APP, state({ policy: 'warn' }), null), true);
    assert.equal(checkKeepsReasons(APP, state({ policy: 'block' }), null), true);
    assert.equal(checkKeepsReasons({ ...APP, organizationId: null }, state({ policy: 'off' }), null), false, 'policy off: nothing is recorded');
    assert.equal(checkKeepsReasons({ ...APP, organizationId: null }, state({ policy: 'off' }), 'warn'), true, 'the organisation\'s minimum counts');
    assert.equal(checkKeepsReasons(APP, state({ policy: 'warn', preexisting: true, baselineAt: null }), null), false, 'published before the check, no baseline yet');
});

test('a table is live when the live publication had it; nothing is live of an app that is not published', () => {
    const model = { tables: [{ key: 'orders_raw' }] };
    assert.equal(tableWasLive({ published: true, model }, null, 'orders_raw'), true);
    assert.equal(tableWasLive({ published: true, model }, null, 'later_raw'), false);
    assert.equal(tableWasLive({ published: false, model: null }, model, 'orders_raw'), false);
});
