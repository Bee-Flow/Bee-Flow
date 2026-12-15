// @typecheck strict
'use strict';

const { envInt } = require('../../utils/envNumber.mts');
const log = require('../../telemetry/log');
const store = require('../../stores/automationStore');
const { createEventQueue, startDelivery } = require('./eventQueue.mts');
const { POLL_FAILURE_THRESHOLD, escalateSubscriptionFailure } = require('./escalation');

const reasons = {
    deferred: 'De gebeurtenis kon nog niet starten. Bee Flow probeert het opnieuw.',
    expired: 'De gebeurtenis kon binnen 24 uur niet starten en is vervallen.',
    denied: 'De eigenaar heeft geen toegang meer tot deze gebeurtenis.',
};

const notices = {
    store: () => store,
    notificationStore: () => require('../../stores/notificationStore'),
};

module.exports = createEventQueue({
    capacity: envInt('AUTOMATION_EVENT_CONCURRENCY', 6, { min: 1, max: 24 }),
    enabled: () => require('../../modules').isModuleActive('automation'),
    claim: store.claimEventDeliveries,
    finish: store.finishEventDelivery,
    start: work => startDelivery(work, {
        load: ({ id, automationId, userId, provider, eventType: event }) =>
            store.getAutomation(automationId, { subscription: { id, userId, provider, event } }),
        open: store.openEventDelivery,
        run: (automation, opts) => require('../../core/automationRunner').executeAutomation(automation, opts),
    }),
    async problem(source, problem) {
        log.warn(`[TriggerBus] delivery ${problem} for subscription ${source.id}`);
        const threshold = problem === 'deferred' ? POLL_FAILURE_THRESHOLD : 1;
        await escalateSubscriptionFailure(notices, source, threshold, reasons[problem]);
    },
    warn: phase => log.warn(`[TriggerBus] event queue ${phase} failed. Pending events remain recoverable.`),
});
