'use strict';
/**
 * Who may run the owner's own things through an app (./ownerReach.mts), on the shapes the product
 * stores: a button wires `onClick: 'act_pay'`, a table `props.addRowActionId`, a screen `events.onOpen`, an
 * action calls another with `{ kind: 'call_action', actionId }`. A builder's change that lets anyone
 * more run an action holding an owner step waits; so does any change of such an action.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/ownerReach.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ownerReachReasons, widenedOwnerActions, holdsOwnerStep } = require('./ownerReach.mts');

const request = { id: 's_req', kind: 'http_request', connectorId: 'con_shop', method: 'POST', path: '/refunds' };
const pay = { kind: 'sequence', name: 'Pay', steps: [{ id: 's_set', kind: 'set_variable', name: 'amount', value: 10 }, request] };
const button = (id, onClick, roles) => ({ id, type: 'button', props: { label: 'Pay' }, onClick, ...(roles ? { visibleToRoles: roles } : {}) });
const screen = (id, children, roles) => ({ id, name: id, ...(roles ? { visibleToRoles: roles } : {}), sections: [{ id: `sec_${id}`, children }] });
const app = (screens, actions = { act_pay: pay }) => ({ roles: [{ id: 'admin' }, { id: 'member' }], screens, actions });
// The stored draft: the owner put the Pay button on an admin-only screen.
const stored = app([screen('scr_admin', [button('btn_pay', 'act_pay')], ['admin']), screen('scr_home', [])]);
const part = (screens) => screens.map((s) => ({ part: `screen:${s.id}`, content: s }));
const waits = (saves) => [...ownerReachReasons(stored, saves).keys()].sort();

test('an action holds an owner step itself or through the actions it calls', () => {
    assert.equal(holdsOwnerStep(stored, 'act_pay'), true);
    const withCaller = { ...stored, actions: { ...stored.actions, act_go: { kind: 'sequence', steps: [{ id: 's1', kind: 'call_action', actionId: 'act_pay' }] } } };
    assert.equal(holdsOwnerStep(withCaller, 'act_go'), true);
});

test('re-creating the admin button without its limit, or an open button on another or a new screen, waits', () => {
    // The admin screen's button moved to an open section of the same screen, under another id.
    const recreated = screen('scr_admin', [button('btn_pay2', 'act_pay')]);
    assert.deepEqual(waits(part([recreated])), ['screen:scr_admin']);
    assert.deepEqual(waits(part([screen('scr_home', [button('btn_x', 'act_pay')])])), ['screen:scr_home']);
    assert.deepEqual(waits([...part([screen('scr_new', [button('btn_y', 'act_pay')])]), { part: 'order', content: ['scr_admin', 'scr_home', 'scr_new'] }]), ['screen:scr_new']);
    // A table's "add row" action and a screen's onOpen are wirings too.
    const table = { id: 'tbl_list', type: 'table', props: { source: { kind: 'records', tableId: 'tbl_orders' }, addRowActionId: 'act_pay' } };
    assert.deepEqual(waits(part([screen('scr_home', [table])])), ['screen:scr_home']);
    assert.deepEqual(waits(part([{ ...screen('scr_home', []), events: { onOpen: 'act_pay' } }])), ['screen:scr_home']);
});

test('a new action that calls the owner action, and the open button that runs it, wait together', () => {
    const saves = [
        { part: 'action:act_new', content: { kind: 'sequence', name: 'Go', steps: [{ id: 's1', kind: 'call_action', actionId: 'act_pay' }] } },
        ...part([screen('scr_home', [button('btn_go', 'act_new')])]),
    ];
    assert.deepEqual(waits(saves), ['action:act_new', 'screen:scr_home']);
    assert.deepEqual(widenedOwnerActions(stored, stored), []);
});

test('any change of an action that holds an owner step waits: the step moved into a loop, or a step that feeds it', () => {
    const intoLoop = { ...pay, steps: [pay.steps[0], { id: 's_loop', kind: 'for_each', items: [1, 2, 3], steps: [request] }] };
    assert.deepEqual(waits([{ part: 'action:act_pay', content: intoLoop }]), ['action:act_pay']);
    const fed = { ...pay, steps: [{ ...pay.steps[0], value: 100000 }, request] };
    assert.deepEqual(waits([{ part: 'action:act_pay', content: fed }]), ['action:act_pay']);
});

test('a builder\'s own wiring that widens nothing of the owner\'s waits for nothing', () => {
    assert.deepEqual(waits(part([screen('scr_home', [button('btn_toast', 'act_toast')])])), []);
    assert.deepEqual(waits(part([screen('scr_admin', [button('btn_pay', 'act_pay'), { id: 'txt', type: 'text', props: { text: 'Hello' } }], ['admin'])])), []);
});
