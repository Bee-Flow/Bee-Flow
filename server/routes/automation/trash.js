// @typecheck
/**
 * The automation trash (Studio → Automations handoff 5).
 *
 *   DELETE /:id          move an automation into the trash (soft delete)
 *   GET    /_trash       the caller's trashed automations, with their purge date
 *   POST   /:id/restore  take one out again, PAUSED
 *
 * A delete would be final and take every run with it (the FKs cascade). Instead
 * the automation is switched off, its remote event subscriptions are revoked
 * (a provider-side subscription would otherwise keep firing at nobody) and it
 * waits in the trash for TRASH_RETENTION_DAYS with its runs, answers tables
 * and "used by" entries intact, so a restore brings back exactly what was
 * there. jobs/automationTrashPurge.js does the final delete and the cleanup
 * the old DELETE did inline.
 *
 * Registered by crud.js (GET /_trash above GET /:id, so the literal wins).
 * Handlers come from a factory so a test can hand them a store of its own.
 */

'use strict';

const { TRASH_RETENTION_DAYS } = require('../../stores/automationStore/lifecycle');
const { projectForViewer } = require('../../automation/access');

/**
 * @param {string | number | Date} deletedAt
 */
function purgeAtOf(deletedAt) {
    if (!deletedAt) return null;
    return new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_DAYS * 86_400_000).toISOString();
}

/**
 * @param {{
 *   store: typeof import('../../stores/automationStore'),
 *   revokeRemoteSubscriptions: (automationId: string, userId: string) => Promise<void>,
 *   wakeComplianceReview?: (a: object, reason: string) => void,
 *   managedParts?: typeof import('../../stores/managedPartsDefault'),
 *   access?: { guard: (req, res, a, need) => Promise<object|null> },
 * }} deps
 *
 * `access` is automation/access.js's guard (handoff 5 sharing): moving a
 * automation to the trash and taking it out again need the OWNER (or an org
 * admin with manage_automations). Without it, the owner alone.
 */
function makeTrashHandlers(deps) {
    const { store, revokeRemoteSubscriptions } = deps;
    // Resolved lazily so a test (or an early require cycle) is not forced to load the stage guard.
    const managedParts = () => deps.managedParts || require('../../stores/managedPartsDefault');
    const wake = typeof deps.wakeComplianceReview === 'function' ? deps.wakeComplianceReview : () => {};
    // The caller's access (owner or org admin), or null after answering 403.
    const ownerOnly = async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, a) => {
        if (deps.access) return deps.access.guard(req, res, a, 'owner');
        if (a.userId === req.session.user.id) return { role: 'owner', via: 'owner' };
        res.status(403).json({ error: 'Forbidden' });
        return null;
    };

    async function trash(/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res) {
        const userId = req.session.user.id;
        const a = await store.getAutomation(req.params.id);
        // Automations only. A reusable Step (kind 'block') lives in the same
        // table but has its own delete (routes/step.js), which refuses while
        // an automation still calls it; and the trash lists automations only,
        // so a Step moved there would be gone from view with its callers broken.
        if (!a || (a.kind || 'automation') !== 'automation') return res.status(404).json({ error: 'Not found' });
        const access = await ownerOnly(req, res, a);
        if (!access) return;
        // An automation a Solution stage manages is retired by a deploy, never
        // trashed. Refused BEFORE the subscriptions below are revoked and
        // deleted: the store guard alone would run after that damage.
        await managedParts().assertManagedWrite({
            kind: 'automation', projectId: a.projectId, changedKeys: ['deletedAt'], liveVersion: a.liveVersion,
        });
        const owner = a.userId || userId;
        const { commitLive } = require('../../automation/commitLive');
        const { draftRevision } = require('../../shared/automation/draftRevision');
        const { automation: trashed, registered } = await commitLive(store,
            { id: a.id, owner, action: 'pause', expectedRevision: draftRevision(a) },
            db => db.trashAutomation(a.id, userId));
        if (trashed && !registered) {
            await revokeRemoteSubscriptions(a.id, owner);
            await store.deleteSubscriptionsForAutomation(a.id);
        }
        if (!trashed) return res.status(404).json({ error: 'Not found' });
        // An automation that was running is not any more: same posture change as
        // a deactivation.
        if (a.isActive) wake(a, 'deactivation');
        // Projected like every other answer: an org admin does not get the
        // owner's builder chat.
        res.json({ success: true, automation: projectForViewer(trashed, access), purgeAt: purgeAtOf(trashed.deletedAt) });
    }

    async function listTrash(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) {
        const rows = await store.listTrash(req.session.user.id);
        res.json({ automations: rows, retentionDays: TRASH_RETENTION_DAYS });
    }

    async function restore(/** @type {import('express').Request<{ id: string }>} */ req, /** @type {import('express').Response} */ res) {
        const a = await store.getAutomation(req.params.id, { includeDeleted: true });
        if (!a || !a.deletedAt) return res.status(404).json({ error: 'Not found', code: 'not_in_trash' });
        const access = await ownerOnly(req, res, a);
        if (!access) return;
        const restored = await store.restoreAutomation(a.id);
        if (!restored) return res.status(404).json({ error: 'Not found', code: 'not_in_trash' });
        res.json({ automation: projectForViewer(restored, access) });
    }

    return { trash, listTrash, restore };
}

module.exports = { makeTrashHandlers, purgeAtOf };
