// @typecheck strict
/**
 * The store has already paused the automation under its running-row lock.
 * A second, delayed write here could undo a deliberate reactivation.
 */

'use strict';

const { REAPER_MAX_ATTEMPTS } = require('../shared');
const { bestEffort } = require('../../../utils/bestEffort');

/**
 * @typedef {{ createNotification: (n: { userId: string, category: string, title: string, message: string }) => Promise<unknown> }} GiveUpNotificationStore
 */

/**
 * @param {{ notificationStore: GiveUpNotificationStore }} stores
 * @returns {(a: { id: string, userId: string, title?: string | null }) => Promise<void>}
 */
function makeGiveUp({ notificationStore }) {
    return async function giveUpOn(a) {
        try {
            await notificationStore.createNotification({
                userId: a.userId,
                category: 'urgent',
                title: `⚠️ Automation failed: ${a.title}`,
                message: `The automation could not complete after ${REAPER_MAX_ATTEMPTS} attempts and was paused. Open it to inspect the last run.`,
            });
        } catch (err) { bestEffort('core/automationRunner/scheduler/giveUp:notify', err); /* non-fatal */ }
    };
}

module.exports = { makeGiveUp };
