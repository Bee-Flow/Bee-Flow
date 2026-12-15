// @typecheck strict
'use strict';

const { envInt } = require('../../utils/envNumber.mts');
const log = require('../../telemetry/log');
const store = require('../../stores/automationStore');
const { createEventQueue } = require('./eventQueue.mts');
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
    async start(work) {
        const { id, automationId, userId, provider, eventType: event, triggerStepId } = work.source;
        const automation = await store.getAutomation(automationId, { subscription: { id, userId, provider, event } });
        if (!automation?.isActive || automation.isDraft) return 'retired';
        // executeAutomation rechecks account, organisation and source access.
        // The lease guards the insert even if a grant check takes two minutes.
        await require('../../core/automationRunner').executeAutomation(automation, {
            triggerKind: 'app_event', rootStepId: triggerStepId ?? null,
            triggerPayload: store.openEventDelivery(work), eventLease: work.lease,
        });
        return 'started';
    },
    async problem(source, problem) {
        log.warn(`[TriggerBus] delivery ${problem} for subscription ${source.id}`);
        const threshold = problem === 'deferred' ? POLL_FAILURE_THRESHOLD : 1;
        await escalateSubscriptionFailure(notices, source, threshold, reasons[problem]);
    },
    warn: phase => log.warn(`[TriggerBus] event queue ${phase} failed. Pending events remain recoverable.`),
});
