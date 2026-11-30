/**
 * "Your meeting note is ready": one bell when a meeting note is saved, opening
 * it in Meetings, and none for a person who switched "Meeting note ready" off
 * (stores/notificationStore reads the event).
 *
 * Run: cd server && node --test core/meetingNotes/meetingReadyNotify.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { notifyMeetingReady } = require('./meetingReadyNotify.mts');

test('rings the bell with a link to the meeting', async () => {
    const seen = [];
    await notifyMeetingReady({ userId: 'u1', transcriptionId: 'm1', title: 'Weekly sync' }, { createNotification: async (n) => { seen.push(n); return n; } });
    assert.deepStrictEqual(seen, [{
        userId: 'u1', category: 'info', title: 'Meeting note ready: Weekly sync',
        message: 'The transcript and summary are ready to read.', link: '/app/meetings/m1', event: 'meeting_ready',
    }]);
});

test('never throws, and does nothing without a person or a meeting', async () => {
    const seen = [];
    const createNotification = async (n) => { seen.push(n); throw new Error('bell down'); };
    await notifyMeetingReady({ userId: 'u1', transcriptionId: 'm1', title: '' }, { createNotification });
    await notifyMeetingReady({ userId: '', transcriptionId: 'm1', title: 'x' }, { createNotification });
    await notifyMeetingReady({ userId: 'u1', transcriptionId: '', title: 'x' }, { createNotification });
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0].title, 'Meeting note ready');
});
