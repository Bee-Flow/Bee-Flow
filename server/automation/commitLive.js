// @typecheck strict
'use strict';

const { HttpError } = require('../core/http/errors');

/** @typedef {typeof import('../stores/automationStore')} AutomationStore */
/** @typedef {Parameters<Parameters<AutomationStore['withLiveChange']>[0]>[0]} LiveStore */
/** @typedef {import('../core/automationModel/automationGraph').AutomationDefinition} Definition */
/** @typedef {{ id: string, owner: string, previousOwner?: string, expectedRevision?: string, action: 'activate' | 'publish' | 'pause' | 'transfer', definition?: Definition, previousLive?: Definition | null }} Change */

/** Plan outside the transaction, including connector lookups and cron evaluation.
 * Null leaves those rows untouched. An empty array retires them.
 * @param {Change} change
 */
async function registrationPlan({ id, owner, action, definition, previousLive }) {
    const events = require('./subscriptionSync');
    const schedules = require('./scheduleSync');
    if (action === 'pause' || !definition) return { subscriptions: [], slots: [] };
    if (action === 'transfer') {
        return { subscriptions: await events.planAppEventSubscriptions(id, owner, definition), slots: null };
    }
    const activate = action === 'activate';
    const updateEvents = activate || !previousLive
        || events.appEventFingerprint(definition) !== events.appEventFingerprint(previousLive);
    const updateSlots = activate || !previousLive
        || schedules.scheduleFingerprint(definition) !== schedules.scheduleFingerprint(previousLive);
    const slots = updateSlots ? schedules.planSecondarySchedules(id, definition, activate, undefined, previousLive) : null;
    if (slots?.some(s => !s.nextRunAt)) {
        throw new HttpError(400, 'invalid_schedule', 'An additional schedule has no next run. Review its time and timezone.');
    }
    const subscriptions = updateEvents ? await events.planAppEventSubscriptions(id, owner, definition) : null;
    return { subscriptions, slots };
}

/**
 * Save the state and its local listeners atomically. Use only the exact retired
 * and newly created row IDs for provider work after COMMIT. A delayed pause
 * must never revoke the subscriptions of a subsequent activation.
 *
 * @template T
 * @param {AutomationStore} store
 * @param {Change} change
 * @param {(db: Omit<LiveStore, 'checkDraft'>) => Promise<T>} save
 */
async function commitLive(store, change, save) {
    // Injected stores without transaction support run their own sync hooks.
    if (typeof store.withLiveChange !== 'function') {
        return { automation: await save(store), registered: false };
    }
    const { subscriptions, slots } = await registrationPlan(change);
    const { id, owner } = change;
    const { replaceAppEventSubscriptions, reconcileRemoteSubscriptions } = require('./subscriptionSync');
    const { replaceSecondarySchedules } = require('./scheduleSync');
    const result = await store.withLiveChange(async db => {
        // State writes and publication already check their own revision.
        // Trash and owner transfer normally check only owner or project.
        if (change.expectedRevision) await db.checkDraft(id, change.expectedRevision);
        const automation = await save(db);
        if (!automation) return { automation, remote: null };
        const remote = subscriptions && await replaceAppEventSubscriptions(db, id, subscriptions);
        if (slots) await replaceSecondarySchedules(db, id, slots);
        return { automation, remote };
    });
    if (result.remote) {
        await reconcileRemoteSubscriptions(id, owner, result.remote.removed, result.remote.added, change.previousOwner);
    }
    return { automation: result.automation, registered: true };
}

module.exports = { commitLive };
