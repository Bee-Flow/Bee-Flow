/**
 * The notification a finished Cowork run sends names what happened, so a person
 * who switched "Cowork task done" or "Cowork needs your answer" off in Settings
 * → Notifications does not get that bell (stores/notificationStore reads it).
 *
 * Run: cd server && node --test core/cowork/agentRunRecord.notification.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { runNotification } = require('./agentRunRecord.mts');

const task = { id: 't1', userId: 'u1', title: 'Weekly report' };
const agent = { name: 'Writer' };
const shape = { category: 'cowork', prefix: '' };

test('a finished run is a "Cowork task done" bell', () => {
    const n = runNotification(task, agent, 'Here it is.', { trigger: null, review: null, shape });
    assert.strictEqual(n.event, 'cowork_done');
    assert.strictEqual(n.userId, 'u1');
});

test('a run that asks for review is a "Cowork needs your answer" bell', () => {
    const n = runNotification(task, agent, 'x', { trigger: null, review: { reason: 'Send?' }, shape });
    assert.strictEqual(n.event, 'cowork_needs_input');
});
