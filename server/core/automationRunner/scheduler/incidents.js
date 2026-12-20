// @typecheck strict
'use strict';

const { ALL_CODES } = require('../automationErrors');
const { claimIncidents } = require('../../../stores/automationStore/incidents');
const { getAutomation } = require('../../../stores/automationStore/automations');
const log = require('../../../telemetry/log');

const MAX_ACTIVE = 4;
let active = 0;

/**
 * @typedef {Awaited<ReturnType<typeof claimIncidents>>[number]} Incident
 * @param {Incident} incident
 */
async function dispatchIncident({ targetId, owner, lease, rootRunId, errorClass }) {
    const target = await getAutomation(targetId);
    if (!target || target.userId !== owner || target.organizationId !== lease.organizationId) return;
    // Never use the error message, summary, title, input, actor or step data.
    const triggerPayload = {
        automationId: lease.sourceId, runId: lease.id, rootRunId,
        category: ALL_CODES.includes(errorClass) ? errorClass : 'AutomationError',
    };
    return require('../execution').executeAutomation(target, {
        triggerKind: 'incident', triggerPayload, eventLease: lease,
    });
}

// Never block the event tick on an external integration. All failures
// before admission leave the claim available for recovery after 30s.
async function recoverIncidents() {
    if (active >= MAX_ACTIVE) return;
    for (const incident of await claimIncidents(MAX_ACTIVE - active)) {
        active++;
        void dispatchIncident(incident)
            .catch(() => log.warn('[AutomationRunner] Could not dispatch an incident'))
            .finally(() => { active--; });
    }
}

module.exports = { dispatchIncident, recoverIncidents };
