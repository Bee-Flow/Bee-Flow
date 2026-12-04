// @typecheck strict
/**
 * The branding store on config rows held in a Map: the store's one dependency
 * (configStore) is replaced on the singleton it calls through, without module
 * mocking, put back after the file's tests, and the rows are emptied before each.
 *
 * Usage: const { rows, store } = require('../testUtils/brandingRows').brandingStoreOnRows(test);
 */

'use strict';

/**
 * @param {{ after: (fn: () => void) => void, beforeEach: (fn: () => void) => void }} test node:test
 */
function brandingStoreOnRows(test) {
    /** @type {Map<string, unknown>} */
    const rows = new Map();
    const configStore = require('../stores/configStore');
    const real = { getConfig: configStore.getConfig, setConfig: configStore.setConfig, deleteConfig: configStore.deleteConfig };
    configStore.getConfig = /** @param {string} key */ async (key) => (rows.has(key) ? structuredClone(rows.get(key)) : null);
    configStore.setConfig = /** @param {string} key @param {unknown} value */ async (key, value) => { rows.set(key, structuredClone(value)); return true; };
    configStore.deleteConfig = /** @param {string} key */ async (key) => rows.delete(key);
    const store = require('../stores/brandingStore');
    test.after(() => { Object.assign(configStore, real); });
    test.beforeEach(() => rows.clear());
    return { rows, store };
}

module.exports = { brandingStoreOnRows };
