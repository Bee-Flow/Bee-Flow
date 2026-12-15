// @typecheck strict
const log = require('../../telemetry/log');
const { HttpError } = require('../http/errors');

/**
 * Every trigger kind runs only for an owner whose account is active and
 * entitled to automations (ownerGate.mts); refused before a run row exists.
 * @param {{ id?: string, userId: string, organizationId?: string | null }} automation
 * @param {string} triggerKind
 */
async function assertOwnerMayRun(automation, triggerKind) {
    let reason;
    try {
        reason = await require('./ownerGate.mts').ownerRefusal(automation);
    } catch {
        log.warn(`[AutomationRunner] Owner verification failed for ${automation.id}`);
        throw new HttpError(503, 'automation_owner_unavailable', 'Could not verify the automation owner. Please try again.');
    }
    if (!reason) return;
    log.info(`[AutomationRunner] ${triggerKind} run of automation ${automation.id} refused: owner ${automation.userId} is ${reason}`);
    throw new HttpError(409, 'automation_owner_inactive', 'The owner of this automation can no longer run it.');
}

module.exports = { assertOwnerMayRun };
