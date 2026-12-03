// @typecheck
/**
 * When covering applies, how a detection answer is read, and the chat's trust row
 * (./shieldDeps.mts, ./trustRow.mts).
 *
 * Run: cd server && node --test core/documents/pagePictures/shieldDeps.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { shieldStateOf, strictOutcome, blocksPersonalData } = require('./shieldDeps.mts');
const { pagesShownRow, PAGES_COVERED } = require('./trustRow.mts');

test('covering applies unless the resolved shield says it is off', () => {
    assert.strictEqual(shieldStateOf({ enabled: true }).on, true);
    assert.strictEqual(shieldStateOf({ enabled: false }).on, false);
    assert.strictEqual(shieldStateOf(null).on, false, 'null: no shield applies to this person');
    assert.deepStrictEqual(shieldStateOf(undefined), { on: true, unknown: true, shield: null }, 'not resolved: covered');
    assert.strictEqual(shieldStateOf({ piiDetectionAction: 'tokenize' }).on, true, 'a shield without its flag: covered');
});

test('a detection answer counts only when it is complete: no detector, degraded or guard-less is a failure', () => {
    assert.deepStrictEqual(strictOutcome(null), { ok: false });
    assert.deepStrictEqual(strictOutcome({ entities: [], degraded: true }), { ok: false });
    assert.deepStrictEqual(strictOutcome({ entities: [{ start: 0, end: 3 }], guardAbsent: true }), { ok: false });
    assert.deepStrictEqual(strictOutcome({ entities: [{ start: 0, end: 3 }] }), { ok: true, entities: [{ start: 0, end: 3 }] });
});

test('the block policy is read the way the attachment scanner reads it', () => {
    assert.strictEqual(blocksPersonalData({ piiDetectionAction: 'block' }), true);
    assert.strictEqual(blocksPersonalData({ piiDetectionAction: 'tokenize', privacyAction: 'block' }), false);
    assert.strictEqual(blocksPersonalData({ privacyAction: 'block' }), true);
    assert.strictEqual(blocksPersonalData(null), false);
});

test('the trust row: none with the shield off, a pages_covered row with it on', () => {
    const off = shieldStateOf({ enabled: false });
    assert.strictEqual(pagesShownRow(off, 'Quote.pdf', { shown: [1], covered: 3, notShown: 0 }), null);
    const row = pagesShownRow(shieldStateOf({ enabled: true }), 'Quote.pdf', { shown: [1, 2], covered: 3, notShown: 1 });
    assert.deepStrictEqual(row, {
        filename: 'Quote.pdf', action: 'pass', reason: PAGES_COVERED, count: 3, mentions: 3, byCategory: {}, pages: {}, pagesShown: [1, 2], pagesNotShown: 1,
    });
});
