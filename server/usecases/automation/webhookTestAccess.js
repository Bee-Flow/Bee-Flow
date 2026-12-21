// @typecheck strict
'use strict';

const { roleFor, roleSatisfies } = require('../../automation/access');
const { draftRevision } = require('../../shared/automation/draftRevision');
const { entryDefinitionOf, resolveTriggerStepId } = require('./runEntry');

/** @typedef {NonNullable<Awaited<ReturnType<typeof import('../../stores/automationStore').getAutomation>>>} Automation */

/**
 * Use the same entry point as the editor's sample runner. A managed
 * automation may have a different deployed copy from the one displayed.
 * @param {Automation} automation
 * @param {string | null | undefined} triggerStepId
 */
async function hasDraftWebhook(automation, triggerStepId) {
    const definition = await entryDefinitionOf(automation);
    if (definition !== automation.definition && automation.liveVersion !== automation.version) return false;
    const { trigger } = resolveTriggerStepId(definition, triggerStepId);
    return trigger?.kind === 'webhook';
}

/**
 * A shared editor can lose access between issuing a temporary credential
 * and receiving the test. Check that authority on each signed request.
 * @param {Automation} automation
 * @param {string | null | undefined} triggerStepId
 * @param {{ createdBy: string, revision: string }} test
 */
async function mayTestWebhook(automation, triggerStepId, test) {
    if (draftRevision(automation) !== test.revision) return false;
    const access = await roleFor(automation, test.createdBy);
    return roleSatisfies(access.role, 'edit') && await hasDraftWebhook(automation, triggerStepId);
}

module.exports = { hasDraftWebhook, mayTestWebhook };
