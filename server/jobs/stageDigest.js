// @typecheck strict
'use strict';

const { isStagePrincipal } = require('../shared/stagePrincipal.mts');
const { resolveRecipientIds } = require('../core/automationModel/notificationRecipients');
const { stageNotice } = require('../core/automationModel/stageNotice.mts');

/**
 * A held message is a past decision about a recipient, not a standing
 * entitlement. Re-evaluate the current audience before sending it.
 * @param {import('./automationDigest').DigestDeps} deps
 * @param {NonNullable<Awaited<ReturnType<import('./automationDigest').DigestDeps['getAutomation']>>>} a
 * @param {import('../core/automationModel/notificationDefaults').EventSettings} ev
 * @param {Awaited<ReturnType<import('./automationDigest').DigestDeps['events']['listPendingBundles']>>[number]} group
 */
async function currentBundle(deps, a, ev, group) {
    if (!isStagePrincipal(a.userId)) return { bundle: group, stageTarget: null };
    if (!ev?.enabled || group.recipient.startsWith('talk:')) return null;
    const stageTarget = await deps.getStageTarget(a);
    if (!stageTarget) return null;
    const ids = await resolveRecipientIds(ev, { automation: a, orgId: a.organizationId, stageTarget },
        { listUsers: () => deps.listUsers() });
    // For an owner-only rule, a change of controller also moves any pending
    // bundle. A removed named recipient has no replacement.
    const ownerOnly = ev.recipients.every(r => r.type === 'owner' || r.type === 'approver');
    const recipient = ownerOnly ? stageTarget.controllerId : group.recipient;
    const channels = group.channels.filter((/** @type {string} */ c) => c !== 'talk' && ev.channels.includes(c));
    if (!ids.includes(recipient) || !channels.length) return null;
    return { bundle: { ...group, recipient, channels }, stageTarget };
}

/**
 * Each stage needs its own settings link. A personal digest must never
 * interpolate a stage's title, counters or results.
 * @param {Map<string, import('./automationDigest').DigestEntry[]>} due
 */
function* digestGroups(due) {
    for (const [recipient, entries] of due) {
        /** @type {Map<string|null, import('./automationDigest').DigestEntry[]>} */
        const groups = new Map();
        for (const entry of entries) {
            const key = entry.stageTarget ? entry.automation.projectId : null;
            const batch = groups.get(key) || [];
            batch.push(entry);
            groups.set(key, batch);
        }
        for (const batch of groups.values()) yield /** @type {const} */ ([recipient, batch]);
    }
}

/**
 * @param {import('../core/automationModel/stageNotice.mts').StageTarget} target
 * @param {Array<{ runs: number, failures: number, waiting: number, held: number }>} items
 */
function stageDigest(target, items) {
    if (!items.some(i => i.runs || i.failures || i.waiting || i.held)) return null;
    const { title, message, link } = stageNotice(target, items.some(i => i.failures) ? 'onError' : 'digest');
    return { subject: title, shortText: title, text: message, link };
}

module.exports = { currentBundle, digestGroups, stageDigest };
