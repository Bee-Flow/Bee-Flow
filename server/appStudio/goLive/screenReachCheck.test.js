'use strict';

/**
 * The reach of a role on a screen (goLive/screenReachCheck.mts): the buttons of a screen, and the lines
 * where what a role sees and what the access contract lets it run disagree.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/screenReachCheck.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { buttonsOf, screenReach } = require('./screenReachCheck.mts');

const DEF = {
    screens: [
        { id: 's1', sections: [{ id: 'sec', children: [
            { id: 'btn_a', type: 'button', props: { label: 'Approve' }, onClick: 'act_a' },
            { id: 'frm', type: 'form', onSubmit: 'act_b', children: [{ id: 'btn_c', type: 'button', props: { label: 'Send' }, onClick: ['act_c', 'act_d'] }] },
            { id: 'txt', type: 'text', props: { text: 'Hello' } },
        ] }] },
        { id: 's2', sections: [{ id: 'sec2', children: [{ id: 'btn_z', type: 'button', onClick: 'act_z' }] }] },
    ],
};

test('the buttons of a screen are the parts that start an action, once per action, of that screen only', () => {
    assert.deepEqual(buttonsOf(DEF, 's1').map((b) => `${b.nodeId}/${b.actionId}`), ['btn_a/act_a', 'frm/act_b', 'btn_c/act_c', 'btn_c/act_d']);
    assert.equal(buttonsOf(DEF, 's1')[0].label, 'Approve');
    assert.deepEqual(buttonsOf(DEF, 's2').map((b) => b.nodeId), ['btn_z']);
});

test('a button the live version let the role use and the screen no longer shows is lost; one shown for an action the role may not run is dead', () => {
    const buttons = buttonsOf(DEF, 's1');
    const lines = screenReach({
        buttons, role: 'clerk', shownNodeIds: new Set(['frm', 'btn_c']),
        allowedBefore: new Set(['act_a', 'act_b', 'act_c']), allowedNow: new Set(['act_b', 'act_c']),
    });
    assert.deepEqual(lines.map((l) => `${l.kind}:${l.nodeId}/${l.actionId}`), ['lost:btn_a/act_a', 'dead:btn_c/act_d']);
});

test('what the role sees and may run agree: no line', () => {
    const lines = screenReach({ buttons: buttonsOf(DEF, 's2'), role: 'r', shownNodeIds: new Set(['btn_z']), allowedBefore: new Set(['act_z']), allowedNow: new Set(['act_z']) });
    assert.deepEqual(lines, []);
});
