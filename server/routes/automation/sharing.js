// @typecheck
/**
 * Who may do what with one automation (Studio → Automations handoff 5).
 *
 *   GET  /:id/shares          the owner, the shares, who steps run as
 *   PUT  /:id/shares          replace the share list (owner or org admin)
 *   POST /:id/transfer-owner  hand the automation to someone who may edit it
 *
 * What each role allows is automation/access.js. This file only reads and
 * writes the list, and it follows the datatable sharing rules
 * (routes/datatables/sharing.js) for the licence:
 *
 *   - ADDING a person or group, or giving someone a STRONGER role, is the paid
 *     collaboration line (`automation_sharing`, Enterprise). Without it the
 *     answer is the standard 403 `feature_locked` body.
 *   - REMOVING a share, or lowering one, is never gated: taking access away
 *     must always be possible, also after a licence lapse.
 *
 * Steps keep running as the OWNER (owner decision 4, no service account), so
 * `runsAs` is always the owner. "Change" in the UI is the transfer below, and
 * the new owner has to be someone who may already edit the automation (an `edit`
 * share, directly or through a group) or an org admin with manage_automations.
 * The previous owner keeps `edit` (stores/automationStore/shares.js).
 *
 * Built by a factory so a test can hand in its own store, user lookups and
 * licence gate; the default router uses the real ones, required lazily.
 */

'use strict';

const express = require('express');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const log = require('../../telemetry/log');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const { isActiveAccount } = require('../../auth/accountStatusGate');
const { editorDraft } = require('../../usecases/automation/editorDraft');
const { commitLive } = require('../../automation/commitLive');
const { checkShareRevision, shareRevision } = require('../../shared/automation/shareRevision.mts');
const { draftRevision, assertCurrentDraft } = require('../../shared/automation/draftRevision');
const { makeAutomationAccess, groupsOf } = require('../../automation/access');
const { fallback } = require('../../utils/bestEffort');

const PRINCIPAL_TYPE_TEXT = 'principalType is "user" or "group".';
const ROLE_TEXT = 'role is "run", "view" or "edit".';
const PRINCIPAL_ID_TEXT = 'principalId is the id of a person or a group.';

const ShareEntry = z.object({
    principalType: z.enum(['user', 'group'], { error: () => PRINCIPAL_TYPE_TEXT }),
    principalId: worded(PRINCIPAL_ID_TEXT).trim().min(1, PRINCIPAL_ID_TEXT).max(200, PRINCIPAL_ID_TEXT),
    role: z.enum(['run', 'view', 'edit'], { error: () => ROLE_TEXT }),
}).strict();

const ExpectedSharesRevision = z.string().regex(/^[a-f0-9]{64}$/, 'Use the sharesRevision from the access list.').optional();
const SharesBody = z.object({
    expectedSharesRevision: ExpectedSharesRevision,
    shares: z.array(ShareEntry, { error: 'shares is the full list of people and groups, [] for none.' }).max(200, 'At most 200 people and groups on one automation.'),
}).strict();

const TRANSFER_TEXT = 'userId is the id of the person who becomes the owner.';
const TargetId = worded(TRANSFER_TEXT).trim().min(1, TRANSFER_TEXT);
const TransferBody = z.object({
    expectedSharesRevision: ExpectedSharesRevision,
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    userId: TargetId,
}).strict();
const Preflight = z.object({
    automationId: z.string().trim().min(1).max(200),
    userId: TargetId.max(200),
    expectedSharesRevision: ExpectedSharesRevision,
}).strict();
const Dependencies = z.object({
    ownerId: z.string().trim().min(1).max(200).optional(),
    q: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(0).max(100000).optional(),
}).strict();

const keyOf = (s) => `${s.principalType}:${s.principalId}`;
const nameOf = u => {
    const name = u?.displayName || u?.name || u?.username;
    return name && !String(name).includes('@') ? String(name) : null;
};

/**
 * @param {{ store?: typeof import('../../stores/automationStore'),
 *   getUser?: typeof import('../../stores/userStore').getUser,
 *   directoryNames?: typeof import('../../stores/userStore').directoryNamesByIds,
 *   hasPermissionInOrg?: typeof import('../../auth/permissions').hasPermissionInOrg,
 *   sharingGate?: import('express').RequestHandler, // for `automation_sharing`
 *   sharingAvailable?: (req: import('express').Request) => Promise<boolean>,
 *   subscriptions?: Pick<typeof import('../../automation/subscriptionSync'), 'revokeRemoteSubscriptions'|'syncAppEventSubscription'|'hasAppEventTrigger'>,
 *   agentBinding?: typeof import('../../automation/agentBinding'),
 *   listDependencies?: typeof import('../../stores/automationStore/ownership').listOwnerDependencies,
 *   inspectHandover?: typeof import('../../automation/handoverCheck.mts').inspectHandover,
 *   assertManagedWrite?: typeof import('../../stores/managedPartsDefault').assertManagedWrite,
 *   listMembers?: typeof import('../../stores/userStore').searchOrgDirectoryNames,
 *   listGroups?: typeof import('../../stores/automationStore').automationGroups }} [overrides]
 */
function makeSharingRouter(overrides = {}) {
    const router = express.Router();
    const store = () => overrides.store || require('../../stores/automationStore');
    const getUser = overrides.getUser || ((id) => require('../../stores/userStore').getUser(id));
    const directoryNames = overrides.directoryNames
        || ((orgId, ids) => require('../../stores/userStore').directoryNamesByIds(orgId, ids));
    const listGroups = overrides.listGroups || ((orgId, ids) => store().automationGroups(orgId, ids));
    const subscriptions = () => overrides.subscriptions || require('../../automation/subscriptionSync');
    const agentBinding = () => overrides.agentBinding || require('../../automation/agentBinding');
    const access = makeAutomationAccess({
        store: overrides.store,
        getUser,
        ...(overrides.hasPermissionInOrg ? { hasPermissionInOrg: overrides.hasPermissionInOrg } : {}),
    });

    let defaultGate = null;
    const sharingGate = overrides.sharingGate || ((/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
        if (!defaultGate) defaultGate = require('../../core/entitlements/entitlements').requireCapability('automation_sharing');
        return defaultGate(req, res, next);
    });
    const sharingAvailable = overrides.sharingAvailable || (async (req) => {
        try {
            const { hasCapability } = require('../../core/entitlements/entitlements');
            return await hasCapability('automation_sharing', {
                userId: req.session?.user?.id || null,
                orgId: req.session?.user?.organizationId || null,
                session: req.session,
                req,
            });
        } catch { return false; }
    });

    /**
     * @param {string} need
     */
    async function loadAutomation(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, need, id = String(req.params.id)) {
        const a = await store().getAutomation(id);
        if (!a) { res.status(404).json({ error: 'Not found' }); return null; }
        const acc = await access.guard(req, res, a, need);
        if (!acc) return null;
        return { a, acc };
    }

    /** The GET answer, also returned after a PUT so the dialog redraws from it. */
    async function describe(a, orgId, shares) {
        const userIds = shares.filter(s => s.principalType === 'user').map(s => s.principalId);
        const groupIds = shares.filter(s => s.principalType === 'group').map(s => s.principalId);
        // A temporary lookup failure must not mark every grant as missing:
        // the next edit would remove those people. Fail the read instead.
        const [users, groups, counts] = await Promise.all([
            orgId ? directoryNames(orgId, [a.userId, ...userIds]) : [],
            orgId && groupIds.length ? listGroups(orgId, groupIds) : [],
            orgId && groupIds.length ? store().countGroupMembers(orgId, groupIds) : new Map(),
        ]);
        const people = new Map();
        for (const user of users) people.set(user.id, user.name);
        const names = new Map();
        for (const group of groups) names.set(group.id, group.name);
        const ownerRef = { userId: a.userId, name: people.get(a.userId) || null };
        const described = shares.map(({ principalType, principalId, role }) => {
            const isGroup = principalType === 'group';
            const name = (isGroup ? names : people).get(principalId);
            return {
                principalType, principalId, role, name: name || null,
                ...(!name ? { missing: true } : {}),
                ...(isGroup && name ? { memberCount: counts.get(principalId) ?? 0 } : {}),
            };
        });
        return { owner: ownerRef, runsAs: ownerRef, shares: described, sharesRevision: shareRevision(a, shares) };
    }

    // ── GET /:id/shares ─────────────────────────────────────────────────
    router.get('/:id/shares', async (req, res) => {
        const loaded = await loadAutomation(req, res, 'view');
        if (!loaded) return;
        const { a, acc } = loaded;
        const orgId = await access.organisationOf(a);
        const shares = await store().listSharesForAutomation(a.id);
        const body = await describe(a, orgId, shares);
        res.json({
            ...body,
            myRole: acc.role,
            canManage: acc.role === 'owner',
            sharingAvailable: !!(await sharingAvailable(req)),
        });
    });

    // ── PUT /:id/shares ─────────────────────────────────────────────────
    // Three steps so the licence gate is the real requireCapability
    // middleware, run only when the new list gives someone MORE access.
    router.put('/:id/shares',
        validate({ body: SharesBody }),
        async (req, res, next) => {
            const loaded = await loadAutomation(req, res, 'owner');
            if (!loaded) return;
            const { a, acc } = loaded;
            const wanted = req.body.shares;

            const seen = new Set();
            for (const s of wanted) {
                if (seen.has(keyOf(s))) throw new HttpError(400, 'duplicate_share', `${s.principalType === 'user' ? 'That person' : 'That group'} is on the list twice.`);
                seen.add(keyOf(s));
                if (s.principalType === 'user' && s.principalId === a.userId) {
                    throw new HttpError(400, 'share_with_owner', 'The owner already has full access; leave them off the list.');
                }
            }

            const orgId = await access.organisationOf(a);
            if (wanted.length && !orgId) {
                throw new HttpError(400, 'no_organisation', 'This automation has no organisation, so it cannot be shared.');
            }
            const userIds = wanted.filter(x => x.principalType === 'user').map(x => x.principalId);
            const groupIds = wanted.filter(x => x.principalType === 'group').map(x => x.principalId);
            if (userIds.length && (await directoryNames(orgId, userIds)).length !== userIds.length) {
                throw new HttpError(400, 'share_user_unknown', 'Someone on the list is not an active member of this organisation.');
            }
            if (groupIds.length && (await listGroups(orgId, groupIds)).length !== groupIds.length) {
                throw new HttpError(400, 'share_group_unknown', 'A group on the list is not a group of this organisation.');
            }

            const existing = await store().listSharesForAutomation(a.id);
            const revision = checkShareRevision(a, existing, req.body.expectedSharesRevision);
            const before = new Map(existing.map(s => [keyOf(s), s.role]));
            // View and run are independent rights. Switching either way adds
            // a capability, though view ranks higher for reading history.
            const widens = wanted.some(s => {
                const role = before.get(keyOf(s));
                return role !== 'edit' && role !== s.role;
            });
            req.automationShares = { a, acc, orgId, wanted, widens, revision };
            next();
        },
        (req, res, next) => (req.automationShares.widens ? sharingGate(req, res, next) : next()),
        async (/** @type {import('express').Request<{ id: string }, any, import('zod').infer<typeof SharesBody>, import('qs').ParsedQs>} */ req, res) => {
            const { a, acc, orgId, wanted, revision } = req.automationShares;
            const saved = await store().replaceSharesForAutomation(a.id, wanted, req.session.user.id, revision);
            log.info(`[automation sharing] ${a.id} shares set to ${saved.length} entr${saved.length === 1 ? 'y' : 'ies'} by ${req.session.user.id}`);
            const body = await describe(a, orgId, saved);
            res.json({
                ...body,
                myRole: acc.role,
                canManage: true,
                sharingAvailable: !!(await sharingAvailable(req)),
            });
        });

    router.get('/_ownership/dependencies', validate({ query: Dependencies }), async (req, res) => {
        const orgId = await access.administeredOrganisation(req.session.user.id);
        if (!orgId) throw new HttpError(403, 'automation_forbidden', 'Only organisation administrators can review ownership.');
        const list = overrides.listDependencies || require('../../stores/automationStore/ownership').listOwnerDependencies;
        res.set('Cache-Control', 'no-store').json(await list(orgId, req.query));
    });

    async function transferTarget(a, targetId, expected) {
        if (targetId === a.userId) throw new HttpError(400, 'already_owner', 'That person already owns this automation.');

        const orgId = await access.organisationOf(a);
        const target = await getUser(targetId).catch((e) => fallback('routes/automation/sharing:makeSharingRouter#2', e, null));
        if (!isActiveAccount(target) || !orgId || target.organizationId !== orgId) {
            throw new HttpError(400, 'transfer_target_unknown', 'That person is not a member of this organisation.');
        }
        const grants = await store().listSharesForAutomation(a.id);
        const expectedSharesRevision = checkShareRevision(a, grants, expected);
        const targetAccess = await access.roleFor(a, targetId);
        const mayOwn = targetAccess.via === 'admin' || (targetAccess.via === 'share' && targetAccess.role === 'edit');
        if (!mayOwn) {
            throw new HttpError(400, 'transfer_target_not_editor', 'Only someone who may edit this automation can become its owner. Give them "Can edit" first.');
        }

        if (a.projectId) {
            const assertWrite = overrides.assertManagedWrite || require('../../stores/managedPartsDefault').assertManagedWrite;
            await assertWrite({ kind: 'automation', projectId: a.projectId, changedKeys: ['ownerId'] });
        }
        const { definitionForRun } = require('../../core/automationRunner/definitionForRun');
        const liveDef = a.liveVersion != null ? definitionForRun(a, { mode: 'live' }).definition : (a.definition || {});
        return { target, orgId, liveDef, expectedSharesRevision };
    }

    router.get('/_ownership/preflight', validate({ query: Preflight }), async (req, res) => {
        const { automationId, userId, expectedSharesRevision } = req.query;
        const loaded = await loadAutomation(req, res, 'owner', automationId);
        if (!loaded) return;
        const { a } = loaded;
        const { target, orgId, liveDef } = await transferTarget(a, userId, expectedSharesRevision);
        const inspect = overrides.inspectHandover || require('../../automation/handoverCheck.mts').inspectHandover;
        const ctx = { owner: userId, previousOwner: a.userId, orgId, groups: groupsOf(target) };
        const live = a.liveVersion != null;
        const reports = [{ live, ...await inspect(liveDef, ctx) }];
        if (live && a.pendingChanges) reports.push({ live: false, ...await inspect(a.definition, ctx) });
        res.set('Cache-Control', 'no-store').json({ revision: draftRevision(a), reports });
    });

    // ── POST /:id/transfer-owner ────────────────────────────────────────
    router.post('/:id/transfer-owner', validate({ body: TransferBody }), async (req, res) => {
        const loaded = await loadAutomation(req, res, 'owner');
        if (!loaded) return;
        const { a } = loaded;
        const me = req.session.user.id;
        const targetId = req.body.userId;
        assertCurrentDraft(a, req.body.expectedRevision);
        const { target, liveDef, expectedSharesRevision } = await transferTarget(a, targetId, req.body.expectedSharesRevision);
        const fromUserId = a.userId;
        const { automation: moved, registered } = await commitLive(store(), {
            id: a.id, owner: targetId, previousOwner: fromUserId, action: 'transfer',
            definition: a.isActive ? liveDef : undefined, expectedRevision: draftRevision(a),
        }, db => db.transferAutomationOwner(a.id, { fromUserId, toUserId: targetId, byUserId: me, expectedSharesRevision }));
        if (!moved) throw new HttpError(409, 'owner_changed', 'The owner of this automation changed in the meantime. Reload and try again.');

        const warnings = [];
        // App-event subscriptions carry the OWNER's id and use their connected
        // account; dispatch skips a subscription that belongs to anyone else.
        // An active automation is re-registered under the new owner from the copy
        // that runs.
        if (moved.isActive && !registered) {
            try {
                const subs = subscriptions();
                if (subs.hasAppEventTrigger(liveDef)) {
                    await subs.revokeRemoteSubscriptions(a.id, fromUserId);
                    await store().deleteSubscriptionsForAutomation(a.id);
                    await subs.syncAppEventSubscription(a.id, targetId, liveDef);
                }
            } catch (e) {
                log.warn(`[automation sharing] subscription re-sync after transfer failed for ${a.id}: ${/** @type {Error} */ (e).message}`);
                warnings.push({
                    code: 'transfer.subscription_resync_failed', params: {},
                    message: 'The automation could not re-connect its event trigger for the new owner. Pause it and switch it on again.',
                });
            }
        }
        log.info(`[automation sharing] ${a.id} ownership moved from ${fromUserId} to ${targetId} by ${me}`);

        // A link to an agent was made on the strength of what the OLD owner may
        // use. The new owner may not be allowed that agent, so the links they
        // could not have made go (the call is refused for them either way).
        const unlinked = await agentBinding().pruneBindingsForOwner({
            automation: moved, actorId: me, deps: overrides.store ? { store: overrides.store } : {},
        });
        if (unlinked.length) {
            warnings.push({
                code: 'transfer.agent_bindings_dropped', params: { count: unlinked.length },
                message: `${unlinked.length === 1 ? 'One agent was' : `${unlinked.length} agents were`} unlinked from this automation because the new owner may not use ${unlinked.length === 1 ? 'it' : 'them'}.`,
            });
        }

        const newOwner = { userId: targetId, name: nameOf(target) };
        const mine = await access.roleFor(moved, me, { session: req.session });
        res.json({
            automation: editorDraft(moved, mine),
            owner: newOwner,
            runsAs: newOwner,
            warnings,
        });
    });

    // ── GET /:id/principals ─────────────────────────────────────────────
    // The people and groups of the automation's organisation, for the sharing
    // dialog and the notification recipients. Scoped to the AUTOMATION (not the
    // caller's session org) and readable by anyone who may see it: the admin
    // lists (/auth/users, /auth/groups) are admin-only, and the approvals
    // directory sits behind the approvals licence. Minimal fields only, the
    // getOrgMembersForDirectory precedent: id and name, never an e-mail.
    const listMembers = overrides.listMembers
        || ((orgId, query, limit) => require('../../stores/userStore').searchOrgDirectoryNames(orgId, query, limit));
    const query = z.object({ q: z.string().trim().max(200).optional() }).strict();
    router.get('/:id/principals', validate({ query }), async (req, res) => {
        const loaded = await loadAutomation(req, res, 'view');
        if (!loaded) return;
        const orgId = await access.organisationOf(loaded.a);
        if (!orgId) return res.json({ users: [], groups: [] });
        const typed = typeof req.query.q === 'string' ? req.query.q : '';
        const [members, orgGroups] = await Promise.all([
            listMembers(orgId, typed, 501), typed ? [] : listGroups(orgId),
        ]);
        const counts = orgGroups.length ? await store().countGroupMembers(orgId, orgGroups.map(g => String(g.id))) : new Map();
        res.json({
            ...(members.length > 500 ? { moreUsers: true } : {}),
            users: members.slice(0, 500).map(u => ({ id: String(u.id), name: nameOf(u) || String(u.id) })),
            groups: orgGroups.map(g => ({
                id: String(g.id), name: g.name || String(g.id), memberCount: counts.get(String(g.id)) ?? 0,
            })),
        });
    });

    return router;
}

module.exports = { makeSharingRouter, SharesBody, TransferBody };
