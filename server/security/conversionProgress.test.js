// @typecheck
/**
 * The rows conversion jobs still have to go through (security/conversionProgress.mts) and how the transition notices
 * word them (security/cryptoTransitionNotices.mts). Pure: a config store double, no database.
 *
 * Run: cd server && node --test security/conversionProgress.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const progress = require('./conversionProgress.mts');
const { noticeText } = require('./cryptoTransitionNotices.mts');
const { readSnapshot } = require('./cryptoTransitionCounters.mts');

afterEach(() => progress.__setForTests(null));

test('a report replaces the one before; an unknown job reads as never reported', async () => {
    /** @type {Map<string, unknown>} */
    const stored = new Map();
    progress.__setForTests({ config: { getConfigFresh: async (k) => stored.get(k), setConfig: async (k, v) => { stored.set(k, v); } } });
    assert.deepStrictEqual(await progress.remainingRows(), { private_messages: null, automation_runs: null, meeting_audio: null, transcript_fields: null, cowork_runs: null, storage_objects: null });
    await progress.reportRemaining('private_messages', 120, new Date('2026-12-10T10:00:00Z'));
    await progress.reportRemaining('private_messages', 7, new Date('2026-12-10T11:00:00Z'));
    assert.deepStrictEqual(await progress.remainingRows(), { private_messages: { remaining: 7, at: '2026-12-10T11:00:00.000Z' }, automation_runs: null, meeting_audio: null, transcript_fields: null, cowork_runs: null, storage_objects: null });
});

test('the notice says what is left, and nothing when nothing is', () => {
    const sentence = progress.remainingSentence({ private_messages: { remaining: 7, at: 'x' }, automation_runs: null, meeting_audio: null, transcript_fields: null, cowork_runs: null, storage_objects: null });
    assert.match(sentence, /^Still to convert: 7 chat messages/);
    assert.strictEqual(progress.remainingSentence({ private_messages: { remaining: 0, at: 'x' }, automation_runs: null, meeting_audio: null, transcript_fields: null, cowork_runs: null, storage_objects: null }), '');
    const text = noticeText('crypto_transition_ending', Date.parse('2027-02-01'), readSnapshot(null), sentence);
    assert.ok(text.message.endsWith(sentence));
});

test('a store that fails never fails the job that reports', async () => {
    progress.__setForTests({ config: { getConfigFresh: async () => { throw new Error('down'); }, setConfig: async () => { throw new Error('down'); } }, log: { warn() {} } });
    await progress.reportRemaining('private_messages', 3);
    assert.deepStrictEqual(await progress.remainingRows(), { private_messages: null, automation_runs: null, meeting_audio: null, transcript_fields: null, cowork_runs: null, storage_objects: null });
});
