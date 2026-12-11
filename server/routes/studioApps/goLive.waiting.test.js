/**
 * GET /:id/golive/waiting (routes/studioApps/goLive.mts) over a real Express app, with the waiting
 * book on one PGlite database shared by two "server processes" (two books, two routers): a poll that
 * the other process answers reads that the publication waits and how it ended, and after a restart
 * a publication whose check stopped reads as interrupted instead of vanishing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/goLive.waiting.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { serve } = require('../../testUtils/routeHarness');
const { makeGoLiveRouter } = require('./goLive.mts');
const { resumeAndSettle, QUIET_MS } = require('../../appStudio/goLive/waitingPublication.mts');
const { waitingWorld } = require('../../appStudio/goLive/waitingPublication.testkit');

const world = waitingWorld();
const pass = (req, res, next) => next();
let running = true;

/** One server process: its own book over the shared database, behind its own router. */
function replica(book) {
    return serve('/api/studio-apps', makeGoLiveRouter({
        requireAuth: pass, requireManageApps: pass, gateOwnedApp: pass,
        getApp: async (id) => (id === 'app_1' ? { id, userId: 'owner', definition: {} } : null),
        canWrite: () => true,
        userOf: () => 'owner',
        gate: () => ({ waitingPublication: (appId) => book.status(appId) }),
        progress: async () => ({ running, done: 0, total: 2, startedAt: null }),
    }), { user: { id: 'owner' } });
}

const bookA = world.book({ roundRunning: async () => running });
const bookB = world.book({ roundRunning: async () => running });
const a = replica(bookA);
const b = replica(bookB);
const poll = async (server) => (await server.call('GET', '/api/studio-apps/app_1/golive/waiting')).body.waiting;

before(() => world.setUp());
after(async () => { a.close(); b.close(); await world.close(); });

test('a poll answered by the other process reads the waiting publication and how it ended', async () => {
    await bookA.set('app_1', async () => ({ ok: true, publishedVersion: 7 }), { by: 'owner', request: { isPublished: true } });
    assert.equal((await poll(b)).state, 'waiting', 'process B knows the publication process A was asked');
    world.clock.at += 4000;
    await resumeAndSettle('app_1', await bookA.take('app_1'));
    const ended = await poll(b);
    assert.deepEqual([ended.state, ended.msg, ended.publishedVersion], ['published', { key: 'studio_golive.waiting_published' }, 7]);
});

test('after a restart the publication whose check stopped reads as interrupted, from any process', async () => {
    await bookA.set('app_1', async () => ({ ok: true }), { by: 'owner', request: { isPublished: true } });
    // Process A restarts: its continuation and its round are gone; a new process answers the polls.
    const restarted = replica(world.book({ roundRunning: async () => running }));
    try {
        world.clock.at += QUIET_MS + 1;
        assert.equal((await poll(restarted)).state, 'waiting', 'while its check still runs it waits');
        running = false;
        const ended = await poll(restarted);
        assert.deepEqual([ended.state, ended.msg], ['refused', { key: 'studio_golive.waiting_interrupted' }]);
        assert.deepEqual((await poll(b)).msg, { key: 'studio_golive.waiting_interrupted' }, 'every process reads the same end');
    } finally {
        restarted.close();
    }
});
