'use strict';

/**
 * A public screen that reads a table visitors may not read (goLive/publicReads.mts), and the line
 * the check before publication shows for it (judge.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/publicReads.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAccessContract } = require('./accessContract.mts');
const { publicReadLines } = require('./publicReads.mts');
const { judge } = require('./judge.mts');
const { variant } = require('./goLive.testkit');

const withList = (def) => {
    def.screens.find((s) => s.id === 'scr_intake').sections[0].children.push({ id: 'lst_orders', type: 'list', props: { source: { kind: 'records', tableId: 'tbl_orders' } } });
};

const linesOf = (change) => {
    const v = variant(change);
    const contract = buildAccessContract(v.def, v.model);
    return publicReadLines(v.def, v.model, contract, contract.names);
};

test('a public screen that lists a table visitors may not read is one line naming the screen and the table', () => {
    const lines = linesOf(withList);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].key, 'public_unreadable:scr_intake:orders');
    assert.equal(lines[0].need, 'ack');
    assert.equal(lines[0].msg.key, 'studio_golive.public_screen_unreadable');
    assert.match(lines[0].text, /the screen “Intake”/);
    assert.match(lines[0].text, /Orders/);
    assert.doesNotMatch(lines[0].text, /tbl_|scr_/);
});

test('no line when the table lets visitors read it, or when only signed-in screens read it', () => {
    assert.deepEqual(linesOf((def, model) => {
        withList(def);
        model.tables[0].access.roles.public = { read: 'all', create: true };
    }), []);
    assert.deepEqual(linesOf((def) => {
        def.screens.find((s) => s.id === 'scr_admin').sections[0].children.push({ id: 'lst_admin', type: 'list', props: { source: { kind: 'records', tableId: 'tbl_orders' } } });
    }), []);
});

test('the check before publication asks to acknowledge the line, also at a first publication', () => {
    const v = variant(withList);
    const contract = buildAccessContract(v.def, v.model);
    const lines = publicReadLines(v.def, v.model, contract, contract.names);
    const j = judge({ policy: 'warn', exempt: false, contract: [], removed: [], reasons: [], publicReads: lines, firstPublication: { who: [], screens: 1, actions: 1, tables: 1 } });
    assert.ok(j.lines.some((l) => l.key === 'public_unreadable:scr_intake:orders' && l.need === 'ack'));
    assert.ok(j.missingAcks.includes('public_unreadable:scr_intake:orders'));
});
