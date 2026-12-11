'use strict';

/**
 * The store of the publication that waits for its check (./waitingPublications.mts) against a REAL
 * Postgres (PGlite): a newer publication replaces the row under a new ticket, a process takes it
 * once, only the ticket it took ends, the end keeps its sentence as a key with values, and ended rows
 * go after the time they are kept.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioApp/waitingPublications.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { waitingWorld } = require('../../appStudio/goLive/waitingPublication.testkit');

const world = waitingWorld({ apps: ['app_1', 'app_2'] });
const { store } = world;

before(() => world.setUp());
after(() => world.close());

test('a waiting publication: who asked and what, taken once, ended by its own ticket only', async () => {
    await store.put('app_1', { ticket: 't1', createdBy: 'owner', request: { isPublished: true, goLiveAcks: ['k'] }, at: '2026-12-11T10:00:00.000Z' });
    const row = await store.read('app_1');
    assert.deepEqual([row.state, row.createdBy, row.request, row.since, row.takenAt, row.endedAt], ['waiting', 'owner', { isPublished: true, goLiveAcks: ['k'] }, '2026-12-11T10:00:00.000Z', null, null]);

    assert.deepEqual(await store.take('app_1', '2026-12-11T10:01:00.000Z'), { ticket: 't1', createdBy: 'owner', request: { isPublished: true, goLiveAcks: ['k'] } });
    assert.equal(await store.take('app_1', '2026-12-11T10:01:01.000Z'), null, 'taken once, by one process');

    // A newer publication replaces it before the older one ends: the older end does not touch it.
    await store.put('app_1', { ticket: 't2', createdBy: 'owner', request: { isPublished: true }, at: '2026-12-11T10:02:00.000Z' });
    assert.equal(await store.settle('app_1', 't1', { state: 'refused', msg: { key: 'studio_golive.waiting_tests_failed' }, at: '2026-12-11T10:03:00.000Z' }), false);
    assert.equal((await store.read('app_1')).state, 'waiting');

    const reason = { key: 'studio_golive.waiting_refused', values: { reason: { key: 'studio_golive.build_stale' } } };
    assert.equal(await store.settle('app_1', 't2', { state: 'refused', msg: reason, at: '2026-12-11T10:04:00.000Z' }), true);
    const ended = await store.read('app_1');
    assert.deepEqual([ended.state, ended.msg, ended.endedAt, ended.request], ['refused', reason, '2026-12-11T10:04:00.000Z', null], 'the request goes with the end');
    assert.equal(await store.settle('app_1', 't2', { state: 'published', msg: { key: 'studio_golive.waiting_published' }, at: '2026-12-11T10:05:00.000Z' }), false, 'it ends once');
});

test('ended rows go after the time they are kept; a waiting one stays until it is quiet too long; the row goes with its app', async () => {
    await store.put('app_2', { ticket: 'w', createdBy: 'owner', request: { isPublished: true }, at: '2026-12-11T09:00:00.000Z' });
    const stale = (quietBefore) => ({ quietBefore, end: { state: 'refused', msg: { key: 'studio_golive.waiting_interrupted' }, at: '2026-12-11T10:30:00.000Z' } });
    assert.equal(await store.purge('2026-12-11T10:30:00.000Z', stale('2026-12-11T08:00:00.000Z')), 1, 'only the ended row of app_1');
    assert.equal(await store.read('app_1'), null);
    assert.equal((await store.read('app_2')).state, 'waiting');
    await store.purge('2026-12-11T10:30:00.000Z', stale('2026-12-11T10:00:00.000Z'));
    const ended = await store.read('app_2');
    assert.deepEqual([ended.state, ended.msg, ended.request, ended.endedAt], ['refused', { key: 'studio_golive.waiting_interrupted' }, null, '2026-12-11T10:30:00.000Z'], 'quiet too long: ended, its request gone');
    await world.pg.query("DELETE FROM studio_apps WHERE id = 'app_2'");
    assert.equal(await store.read('app_2'), null);
});
