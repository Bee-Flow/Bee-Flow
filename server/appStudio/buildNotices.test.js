'use strict';
/**
 * The notifications of building an app with several people (./buildNotices.mts): who is told what,
 * by key with values for the person's language, with a link into the product and nothing else.
 * Run: cd server && node --test appStudio/buildNotices.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { builderAdded, builderRemoved, changesHeld, changeDecided, buildersLink } = require('./buildNotices.mts');

const APP = { id: 'app_1', name: 'Orders', userId: 'u-owner' };
const NAMES = { 'u-owner': 'Olga', 'u-b': 'Bram' };

function deps() {
    const sent = [];
    return { sent, notify: async (n) => { sent.push(n); }, nameOf: async (id) => NAMES[id] || 'Someone', warn: () => {} };
}

test('the owner hears that changes wait, with a link that opens the app\'s builders', async () => {
    const d = deps();
    await changesHeld(APP, 'u-b', 2, d);
    assert.equal(d.sent.length, 1);
    const [n] = d.sent;
    assert.equal(n.userId, 'u-owner');
    assert.equal(n.link, buildersLink(APP.id));
    assert.equal(n.link, '/app/studio/apps/app_1/builders');
    assert.deepEqual(n.words.message, { id: 'studio_builders.notice_held_message_plural', vars: { app: 'Orders', name: 'Bram', count: 2 } });
    // Nothing to say for no change, or for the owner's own save.
    await changesHeld(APP, 'u-b', 0, d);
    await changesHeld(APP, 'u-owner', 1, d);
    assert.equal(d.sent.length, 1);
    // One change is said as one.
    await changesHeld(APP, 'u-b', 1, d);
    assert.equal(d.sent[1].words.message.id, 'studio_builders.notice_held_message');
    assert.match(d.sent[1].message, /made a change to Orders/);
});

test('the builder hears what the owner decided, with the owner\'s reason when there is one', async () => {
    const d = deps();
    await changeDecided(APP, 'u-b', 'confirmed', '', d);
    await changeDecided(APP, 'u-b', 'rejected', '', d);
    await changeDecided(APP, 'u-b', 'rejected', '  Not this quarter ', d);
    assert.deepEqual(d.sent.map((n) => [n.userId, n.words.message.id]), [
        ['u-b', 'studio_builders.notice_confirmed_message'],
        ['u-b', 'studio_builders.notice_rejected_message'],
        ['u-b', 'studio_builders.notice_rejected_reason_message'],
    ]);
    assert.equal(d.sent[2].words.message.vars.reason, 'Not this quarter');
    assert.equal(d.sent[2].message, 'Olga turned down your change to Orders: Not this quarter');
    // A change without a builder, or the owner's own, tells nobody.
    await changeDecided(APP, null, 'confirmed', '', d);
    await changeDecided(APP, 'u-owner', 'confirmed', '', d);
    assert.equal(d.sent.length, 3);
});

test('a new builder hears who added them; a failing notice is logged, never thrown', async () => {
    const d = deps();
    await builderAdded(APP, 'u-b', 'u-owner', d);
    assert.equal(d.sent[0].words.title.id, 'studio_builders.notice_added_title');
    assert.equal(d.sent[0].link, '/app/studio/apps/app_1');
    const warned = [];
    await builderAdded(APP, 'u-b', 'u-owner', { ...d, notify: async () => { throw new Error('down'); }, warn: (m) => warned.push(m) });
    assert.equal(warned.length, 1);
});

test('a builder taken off the app is told; a failing name lookup is logged, never thrown', async () => {
    const d = deps();
    await builderRemoved(APP, 'u-b', 'u-owner', d);
    assert.equal(d.sent[0].words.title.id, 'studio_builders.notice_removed_title');
    await builderRemoved(APP, 'u-b', 'u-b', d);
    assert.equal(d.sent.length, 1, 'someone who left is not told');
    const warned = [];
    await builderRemoved(APP, 'u-b', 'u-owner', { ...d, nameOf: async () => { throw new Error('users down'); }, warn: (m) => warned.push(m) });
    assert.equal(warned.length, 1);
});
