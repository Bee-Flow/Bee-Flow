/**
 * auth/permissionsCache.js onInvalidateAll: a cache that depends on role definitions (orgRolePolicy's overrides,
 * orgRoleCatalog's custom roles) registers here and is cleared by invalidateAllPermissionCaches, on this replica and
 * on every other one (the '*' message on the pub/sub channel, handled by _handleInvalidateMessage).
 *
 * No Redis here (no REDIS_URL): the local clear is the whole of invalidateAllPermissionCaches.
 *
 * Run: cd server && node --test auth/permissionsCache.invalidateAll.test.js
 */

process.env.NODE_ENV = 'test';
delete process.env.REDIS_URL;

const { test } = require('node:test');
const assert = require('node:assert/strict');

const cache = require('./permissionsCache');

test('a registered hook runs on invalidateAllPermissionCaches, and on another replica\'s full clear', async () => {
    let calls = 0;
    const off = cache.onInvalidateAll(() => { calls += 1; });
    await cache.invalidateAllPermissionCaches();
    assert.equal(calls, 1, 'locally');

    cache._handleInvalidateMessage('bf:perms:invalidate', '*');
    assert.equal(calls, 2, 'another replica asked for a full clear');
    cache._handleInvalidateMessage('bf:perms:invalidate', 'u1');
    assert.equal(calls, 2, 'one user\'s invalidation clears no role cache');
    cache._handleInvalidateMessage('bf:uex:invalidate', '*');
    assert.equal(calls, 2, 'the user-exists channel is another cache');

    off();
    await cache.invalidateAllPermissionCaches();
    assert.equal(calls, 2, 'unregistered');
});

test('a hook that throws does not stop the others or the clear', async () => {
    let ran = false;
    const offBad = cache.onInvalidateAll(() => { throw new Error('boom'); });
    const offGood = cache.onInvalidateAll(() => { ran = true; });
    cache._permCache.set('u9', { perms: ['x'], ts: Date.now() });
    await cache.invalidateAllPermissionCaches();
    assert.equal(ran, true);
    assert.equal(cache._permCache.has('u9'), false);
    offBad(); offGood();
});

test('orgRolePolicy and orgRoleCatalog register their caches', () => {
    const before = cache._invalidateAllHookCount();
    require('./orgRolePolicy');
    require('./orgRoleCatalog.mts');
    assert.equal(cache._invalidateAllHookCount(), before + 2);
});
