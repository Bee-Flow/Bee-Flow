// @typecheck strict
'use strict';

const { withTransaction, initDB } = require('./core');
const { makeLifecycleStore } = require('./lifecycle');
const { updateAutomationWith } = require('./automations');
const { createSubscription, deleteSubscriptionsForAutomation } = require('./subscriptions');
const { upsertSchedule, deleteSchedulesExcept } = require('./schedules');

/**
 * A change of live version, active state, event routes and schedule slots
 * has a single commit point. The first write locks the automation and checks
 * the reviewed revision. No provider requests belong inside this transaction.
 * @param {import('pg').PoolClient} client
 */
function liveStore(client) {
    return {
        publishWorkingCopy: makeLifecycleStore(client).publishWorkingCopy,
        /** @type {typeof import('./automations').updateAutomation} */
        updateAutomation: (id, updates, actor, opts) => updateAutomationWith(client, id, updates, actor, opts),
        /** @type {typeof createSubscription} */
        createSubscription: spec => createSubscription(spec, client),
        /** @type {typeof deleteSubscriptionsForAutomation} */
        deleteSubscriptionsForAutomation: id => deleteSubscriptionsForAutomation(id, client),
        /** @type {typeof upsertSchedule} */
        upsertSchedule: spec => upsertSchedule(spec, client),
        /** @type {typeof deleteSchedulesExcept} */
        deleteSchedulesExcept: (id, keep) => deleteSchedulesExcept(id, keep, client),
    };
}

/**
 * @template T
 * @param {(db: ReturnType<typeof liveStore>) => Promise<T>} write
 * @returns {Promise<T>}
 */
async function withLiveChange(write) {
    await initDB();
    return withTransaction(client => write(liveStore(client)));
}

module.exports = { withLiveChange };
