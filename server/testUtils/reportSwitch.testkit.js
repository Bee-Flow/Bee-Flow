'use strict';

/**
 * What the tests of the report features (matrix, export, delivery, threshold) share: the switch of
 * report delivery on or off around a function, an env value around a function, and the readers of a
 * measure read over a measure world (testUtils/measureWorld.testkit.js).
 */

const { _setOrgStore } = require('../appStudio/featureSwitch.mts');

/** `fn` with STUDIO_REPORT_DELIVERY_ENABLED on or off and no organisation setting; both put back afterwards. */
async function withSwitch(on, fn) {
    const was = process.env.STUDIO_REPORT_DELIVERY_ENABLED;
    process.env.STUDIO_REPORT_DELIVERY_ENABLED = on ? '1' : '0';
    _setOrgStore({ read: async () => null, write: async () => {} });
    try { return await fn(); } finally {
        _setOrgStore();
        if (was === undefined) delete process.env.STUDIO_REPORT_DELIVERY_ENABLED; else process.env.STUDIO_REPORT_DELIVERY_ENABLED = was;
    }
}

/** `fn` with these env values set; each is put back afterwards, also when `fn` throws. */
async function withEnv(vars, fn) {
    const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try { return await fn(); } finally {
        for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}

/** The readers a measure read takes (appStudio/measureRead.mts), over the database of `world`. */
function measureReadDeps(world, over = {}) {
    return {
        assertEngine: async () => {},
        query: async (_scope, _app, sql, params) => world.engine.query(sql, params),
        dataVersions: async () => ({}),
        cache: null,
        now: () => new Date('2026-12-10T12:00:00Z'),
        timeZone: async () => 'Europe/Amsterdam',
        ...over,
    };
}

/**
 * A measure world with the answer cache next to it, opened before the tests of the file and closed after:
 * `state.world` and `state.cache` are there once the tests run.
 * @returns {{ world: any, cache: any }}
 */
function useCachedWorld() {
    const { before, after } = require('node:test');
    const { openCachedMeasureWorld } = require('./measureWorld.testkit');
    const pool = require('./pglitePool').usePglitePool();
    const state = { world: null, cache: null };
    before(async () => { ({ world: state.world, cache: state.cache } = await openCachedMeasureWorld(pool.pg)); });
    after(async () => { await state.world.close(); await pool.close(); });
    return state;
}

module.exports = { withSwitch, withEnv, measureReadDeps, useCachedWorld };
