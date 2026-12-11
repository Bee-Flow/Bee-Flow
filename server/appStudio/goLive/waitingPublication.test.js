'use strict';

/**
 * The publication that waits for its check (goLive/waitingPublication.mts): what the editor reads
 * while it waits, how it ended, that a newer publication is never ended by the older one's end, and
 * that the book holds across server processes and a restart (it lives in the database: two books
 * over one database stand in for two processes, a new book for the process after a restart).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/waitingPublication.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { endOfResume, endOfRound, resumeAndSettle, KEEP_MS, QUIET_MS, FORGET_MS } = require('./waitingPublication.mts');
const { waitingWorld } = require('./waitingPublication.testkit');

const world = waitingWorld({ apps: ['app_1', 'app_2', 'app_3', 'app_4', 'app_5', 'app_6', 'app_7'] });
test.before(() => world.setUp());
test.after(() => world.close());

test('a waiting publication reads as waiting, then as how it ended, for a while', async () => {
    const book = world.book();
    assert.equal(await book.status('app_1'), null);
    await book.set('app_1', async () => ({ ok: true, publishedVersion: 4 }), { by: 'owner', request: { isPublished: true } });
    assert.deepEqual(await book.status('app_1'), {
        state: 'waiting', since: '2026-12-11T10:00:00.000Z', endedAt: null,
        msg: { key: 'studio_golive.waiting_running' }, text: 'The check runs. The app is published by itself as soon as it is green.',
    });
    const taken = await book.take('app_1');
    assert.equal(await book.take('app_1'), null, 'a continuation runs once');
    world.clock.at += 5000;
    await resumeAndSettle('app_1', taken);
    const ended = await book.status('app_1');
    assert.deepEqual([ended.state, ended.publishedVersion, ended.endedAt], ['published', 4, '2026-12-11T10:00:05.000Z']);
    world.clock.at += KEEP_MS + 1;
    assert.equal(await book.status('app_1'), null, 'the end is forgotten after a while');
});

test('the end of an older publication does not end a newer one, even when the newer one was taken too', async () => {
    const book = world.book({ roundRunning: async () => true });
    await book.set('app_2', async () => ({}));
    const older = await book.take('app_2');
    await book.set('app_2', async () => ({}));
    const newer = await book.take('app_2');
    await older.settle({ state: 'published', msg: { key: 'studio_golive.waiting_published' }, publishedVersion: 1 });
    assert.equal((await book.status('app_2')).state, 'waiting', 'the older end lands nowhere');
    await newer.settle(endOfRound('failed'));
    assert.deepEqual((await book.status('app_2')).msg, { key: 'studio_golive.waiting_tests_failed' }, 'the newer one ends with its own end');
});

test('another process reads how it ended, and publishes a request it did not hear itself', async () => {
    // Process B was asked; the check runs and ends in process A, which publishes B's request again.
    const resumed = [];
    const a = world.book({ resumeOf: () => async (appId, userId, request) => { resumed.push([appId, userId, request]); return { ok: true, publishedVersion: 9 }; } });
    const b = world.book();
    await b.set('app_3', async () => { throw new Error('the continuation of process B runs only in process B'); }, { by: 'owner', request: { isPublished: true, goLiveAcks: ['k'] } });
    assert.equal((await a.status('app_3')).state, 'waiting', 'process A reads that it waits');
    await resumeAndSettle('app_3', await a.take('app_3'));
    assert.deepEqual(resumed, [['app_3', 'owner', { isPublished: true, goLiveAcks: ['k'] }]]);
    const ended = await b.status('app_3');
    assert.deepEqual([ended.state, ended.msg, ended.publishedVersion], ['published', { key: 'studio_golive.waiting_published' }, 9]);
});

test('after a restart: a check that still runs keeps it waiting; one that stopped ends it as interrupted', async () => {
    let running = true;
    await world.book().set('app_4', async () => ({ ok: true }), { by: 'owner', request: { isPublished: true } });
    const restarted = world.book({ roundRunning: async () => running });
    world.clock.at += QUIET_MS + 1;
    assert.equal((await restarted.status('app_4')).state, 'waiting', 'its check runs (in another process)');
    running = false;
    const ended = await restarted.status('app_4');
    assert.deepEqual([ended.state, ended.msg], ['refused', { key: 'studio_golive.waiting_interrupted' }]);
    assert.match(ended.text, /Publish again/);
});

test('a process that takes a publication it cannot publish again ends it as interrupted, never silently', async () => {
    await world.book().set('app_5', async () => ({ ok: true }), { by: 'owner', request: { isPublished: true } });
    const restarted = world.book();
    await resumeAndSettle('app_5', await restarted.take('app_5'));
    assert.deepEqual((await restarted.status('app_5')).msg, { key: 'studio_golive.waiting_interrupted' });
});

test('a publication nobody follows ends without a poll: before a later round, and after a day at any write', async () => {
    const resumed = [];
    const book = world.book({ resumeOf: () => async (...asked) => { resumed.push(asked); return { ok: true }; } });
    await world.book().set('app_6', async () => ({ ok: true }), { by: 'owner', request: { isPublished: true, removedNameReasons: [{ kind: 'field', name: 'note', reason: 'typed' }] } });
    world.clock.at += 3 * 24 * 60 * 60 * 1000;
    await book.endIfStopped('app_6');
    assert.equal(await book.take('app_6'), null, 'a later round takes nothing');
    const row = await world.store.read('app_6');
    assert.deepEqual([row.state, row.msg, row.request, resumed], ['refused', { key: 'studio_golive.waiting_interrupted' }, null, []]);

    // Unread and never followed by a round: the next write of any app ends it, and it goes later.
    await world.book().set('app_7', async () => ({ ok: true }), { by: 'owner', request: { isPublished: true } });
    world.clock.at += FORGET_MS + 1;
    await book.set('app_1', async () => ({}));
    assert.deepEqual([(await world.store.read('app_7')).state, (await world.store.read('app_7')).request], ['refused', null]);
    world.clock.at += KEEP_MS + 1;
    await book.set('app_1', async () => ({}));
    assert.equal(await world.store.read('app_7'), null, 'then the row goes');
});

test('the ends say why in a sentence: a red round, a broken round, a refusal with or without its sentence', () => {
    assert.deepEqual(endOfRound('failed').msg, { key: 'studio_golive.waiting_tests_failed' });
    assert.deepEqual(endOfRound('infra').msg, { key: 'studio_golive.waiting_round_broken' });
    assert.equal(endOfResume({ ok: false, status: 202, body: { code: 'golive.pending' } }), null, 'told to wait again: still waiting');
    const reason = { key: 'studio_golive.sentence_blocked_publish' };
    assert.deepEqual(endOfResume({ ok: false, status: 409, body: { goLive: { sentenceMsg: reason } } }).msg, { key: 'studio_golive.waiting_refused', values: { reason } });
    assert.deepEqual(endOfResume({ ok: false, status: 422, body: { errors: [] } }).msg, { key: 'studio_golive.waiting_refused_invalid' });
    assert.deepEqual(endOfResume({ ok: false, status: 404, body: { code: 'app_not_found' } }).msg, { key: 'studio_golive.waiting_app_gone' });
    assert.deepEqual(endOfResume(null).msg, { key: 'studio_golive.waiting_refused_plain' }, 'publishing again threw');
});

test('a code build refusal on the way says its own sentence, or the sentence the check has for that build', () => {
    const own = { key: 'studio_code.publish_build_failed' };
    assert.deepEqual(endOfResume({ ok: false, status: 409, body: { code: 'code.build_failed', error: 'English', msgs: [own] } }).msg, { key: 'studio_golive.waiting_refused', values: { reason: own } });
    for (const [code, line] of [['code.build_stale', 'build_stale'], ['code.build_failed', 'build_red'], ['code.not_built', 'build_missing']]) {
        assert.deepEqual(endOfResume({ ok: false, status: 409, body: { code, error: 'English' } }).msg, { key: 'studio_golive.waiting_refused', values: { reason: { key: `studio_golive.${line}` } } });
    }
});
