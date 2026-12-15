// @typecheck strict
'use strict';

// The concurrency guarantee itself is covered with a real database in
// ncScope.automation.test.js. Keep the route and policy tests in memory.
/** @param {Map<string, unknown>} store */
function scopeReadsAndEdits(store) {
    return {
        /** @param {string[]} keys */
        getConfigsByKeys: async keys => Object.fromEntries(keys.filter(k => store.has(k)).map(k => [k, store.get(k)])),
        /** @param {string} key @param {(row: unknown) => unknown} edit */
        async mutateConfig(key, edit) {
            const next = edit(store.get(key) ?? null);
            await this.setConfig(key, next);
            return next;
        },
        /** @param {string} key @param {unknown} row */
        setConfig: async (key, row) => { store.set(key, row); },
    };
}

module.exports = { scopeReadsAndEdits };
