// @typecheck
'use strict';

/**
 * The crypto transition window for tests of the second signature: the real
 * security/cryptoTransition.mts on in-memory stores, with a clock the test moves.
 *
 *   const w = await startWindow();   // started on T0, the clock one day in
 *   w.afterTheWindow();              // the clock 61 days in: older forms are refused
 *   w.insideTheWindow();
 *   (await w.counted()).total        // what was counted as missing_pqs
 *   w.sent                           // the notices to administrators
 *   await w.stop();                  // in after()
 */

const transition = require('../security/cryptoTransition.mts');

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-08T10:00:00.000Z');

async function startWindow() {
    delete process.env.CRYPTO_FALLBACK_DAYS;
    /** @type {Map<string, unknown>} */
    const config = new Map([[transition.STARTED_AT_KEY, new Date(T0).toISOString()]]);
    /** @type {Set<string>} */
    const claimed = new Set();
    /** @type {Array<{ orgId: string, title: string, message: string, category: string }>} */
    const sent = [];
    let now = T0 + DAY;
    transition.__resetForTests({
        config: {
            getConfigFresh: async (key) => structuredClone(config.get(key) ?? null),
            mutateConfig: async (key, mutator) => {
                const next = JSON.parse(JSON.stringify(mutator(structuredClone(config.get(key) ?? null))));
                config.set(key, next);
                return next;
            },
        },
        claims: {
            markNotified: async (orgId, kind, id, offset) => {
                const k = [orgId, kind, id, offset].join('#');
                if (claimed.has(k)) return false;
                claimed.add(k);
                return true;
            },
        },
        notices: { notify: async (orgId, notice) => { sent.push({ orgId, ...notice }); return 1; } },
        orgs: { getAllOrganizations: async () => [] },
        log: { warn: () => {}, info: () => {} },
    });
    transition.__setClockForTests(() => now);
    await transition.start();
    return {
        sent,
        insideTheWindow() { now = T0 + DAY; },
        afterTheWindow() { now = T0 + 61 * DAY; },
        /** What was counted as `missing_pqs` so far. */
        counted: async () => (await transition.counters()).missing_pqs,
        async stop() {
            await transition.stop();
            transition.__resetForTests(null);
        },
    };
}

module.exports = { startWindow };
