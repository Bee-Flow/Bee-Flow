'use strict';

/**
 * The report records of an app in the config store (stores/studioReportState.mts): all of them go with
 * the app, an erased person's id leaves every opt-out record (an emptied record goes), and nothing of
 * another app is touched.
 *
 * Run: cd server && node --test stores/studioReportState.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { deliveredKey, eraseOptOutsOf, forgetAppReports, optOutKey, thresholdKey } = require('./studioReportState.mts');

function memoryStore(entries) {
    const map = new Map(entries);
    return {
        map,
        getConfigFresh: async (k) => (map.has(k) ? map.get(k) : null),
        setConfig: async (k, v) => { map.set(k, v); },
        deleteConfig: async (k) => map.delete(k),
        listKeysWithPrefix: async (p) => [...map.keys()].filter((k) => k.startsWith(p)),
    };
}

test('a deleted app takes its opt-outs, threshold states and delivery marks with it, and only its own', async () => {
    const store = memoryStore([
        [optOutKey('app_1'), { userIds: ['u1'] }], [thresholdKey('app_1', 'trg'), { met: true }], [deliveredKey('app_1', 'abc'), { at: 1 }],
        [optOutKey('app_10'), { userIds: ['u1'] }], [thresholdKey('app_10', 'trg'), { met: true }], [deliveredKey('app_10', 'abc'), { at: 1 }],
    ]);
    await forgetAppReports('app_1', store);
    assert.deepEqual([...store.map.keys()].sort(), [deliveredKey('app_10', 'abc'), optOutKey('app_10'), thresholdKey('app_10', 'trg')].sort());
});

test('an erased account leaves every opt-out record; a record left empty goes; other people stay', async () => {
    const store = memoryStore([
        [optOutKey('app_1'), { userIds: ['gone', 'stays'] }],
        [optOutKey('app_2'), { userIds: ['gone'] }],
        [optOutKey('app_3'), { userIds: ['stays'] }],
    ]);
    assert.equal(await eraseOptOutsOf('gone', store), 2);
    assert.deepEqual(Object.fromEntries(store.map), { [optOutKey('app_1')]: { userIds: ['stays'] }, [optOutKey('app_3')]: { userIds: ['stays'] } });
});
