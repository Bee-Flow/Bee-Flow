// @typecheck
/**
 * Who may do what with one automation (Studio → Automations handoff 5, sharing
 * and roles).
 *
 * Until now every automation route asked one question, `a.userId === me`, and
 * answered 403 to everybody else. An automation can now be shared with a person or
 * an organisation group in one of three roles, and this module is the ONE place
 * that turns "this caller, this automation" into a role:
 *
 *   owner  the person the automation belongs to. Steps run as them.
 *   edit   change steps and settings, activate, publish, pause. Not delete,
 *          not change who it is shared with, not hand it to someone else.
 *   view   read the steps and every run, read-only. A viewer does NOT start
 *          runs (mayStartRun): `view` ranks above `run` for reading only.
 *   run    start it (manual run, Test, an app button later) and see ONLY the
 *          runs they started themselves.
 *
 * Org admins holding `manage_automations` in the automation's organisation keep
 * full (owner-level) access; the answer says so (`via: 'admin'`). That
 * permission by itself opens the organisation's log only.
 *
 * THREE RULES, each one a mistake that is easy to make:
 *
 *  1. THE OWNER PATH COSTS NOTHING. `a.userId === me` answers before any
 *     lookup, so the common case (your own automation) is exactly as cheap as the
 *     check it replaces, and a route test that never shares anything never
 *     reaches a store.
 *
 *  2. A SHARE NEVER CROSSES AN ORGANISATION. The caller's organisation is read
 *     fresh from `users` (never the session, which a moved user still carries)
 *     and must be the automation's (its stored organisation, else its owner's). A
 *     share row that names a person who has since left grants them nothing.
 *
 *  3. FAIL CLOSED. A lookup that throws is "no role", logged, never a guess.
 *
 * A lapsed `automation_sharing` licence does NOT revoke existing shares: the
 * licence gates making or widening a share (routes/automation/sharing.js),
 * the same drain exemption datatables use, so a licence lapse never locks a
 * colleague out of an automation they run every morning.
 *
 * Dependencies are injected (makeAutomationAccess) so tests hand in their own
 * store and user lookups; the module requires nothing at load time.
 */

'use strict';

const log = require('../telemetry/log');
const { isActiveAccount } = require('../auth/accountStatusGate');
const { fallback } = require('../utils/bestEffort');
const { HttpError } = require('../core/http/errors');

const ROLES = Object.freeze(['run', 'view', 'edit']);
const RANK = Object.freeze({ run: 1, view: 2, edit: 3, owner: 4 });
const NEEDS = Object.freeze(['run', 'view', 'edit', 'owner']);

/**
 * Does `role` include what `need` asks for? Unknown either way is no.
 * @param {string | null | undefined} role
 * @param {string} need
 */
function roleSatisfies(role, need) {
    if (!role || !need) return false;
    const have = RANK[role];
    const want = RANK[need];
    return typeof have === 'number' && typeof want === 'number' && have >= want;
}

/**
 * May this caller START a run (Run now, run again, an agent or MCP start)? The
 * `run` role exists for exactly that, and edit and up may; `view` is read-only,
 * so the rank order (view above run) answers reading, never starting. A view
 * share next to a run share (roleFor's `runShare`) still starts.
 *
 * @param {string|null|undefined|{ role?: string|null, runShare?: boolean }} access  a role, or a roleFor answer
 */
function mayStartRun(access) {
    const role = typeof access === 'string' ? access : access?.role;
    if (typeof access === 'object' && access?.runShare === true) return true;
    return role === 'run' || roleSatisfies(role, 'edit');
}

/** The 403 for a caller who may see an automation but not start it. */
function runStartForbidden() {
    return new HttpError(403, 'automation_run_forbidden',
        'You can view this automation but not start it. Ask its owner for the run or edit role.');
}

/**
 * The strongest of a list of share roles, or null.
 * @param {string[]} roles
 * @returns {keyof typeof RANK | null}
 */
function strongestRole(roles) {
    /** @type {keyof typeof RANK | null} */
    let best = null;
    for (const r of roles || []) {
        if (!RANK[r]) continue;
        if (!best || RANK[r] > RANK[best]) best = /** @type {keyof typeof RANK} */ (r);
    }
    return best;
}

/** `users.groups` arrives as an array or as JSON text, depending on the reader. */
function groupsOf(user) {
    const g = user?.groups;
    if (Array.isArray(g)) return g.filter(x => typeof x === 'string');
    if (typeof g === 'string') {
        try {
            const parsed = JSON.parse(g || '[]');
            return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
        } catch { return []; }
    }
    return [];
}

const NONE = Object.freeze({ role: null, via: null });

/**
 * @typedef {{
 *   store?: { listSharesForAutomation: (id: string, viewer?: { userId: string, groupIds: string[] }) => Promise<Array<{principalType: string, principalId: string, role: string}>>, getAutomation?: (id: string) => Promise<{ id?: string, userId?: string, organizationId?: string | null } | null> },
 *   getUser?: (id: string) => Promise<any>,
 *   getAccessGroups?: (ids: string[]) => Promise<unknown[]>,
 *   hasPermissionInOrg?: (userId: string, permission: string, organizationId: string) => Promise<boolean>,
 * }} AccessLookups
 */

/** @param {AccessLookups} overrides */
function adminCheck(overrides) {
    const getAccessGroups = overrides.getAccessGroups
        || ((ids) => require('../stores/userStore').getAllGroups({ accessIds: ids }));
    const hasPermissionInOrg = overrides.hasPermissionInOrg
        || ((id, perm, orgId) => require('../auth/permissions').hasPermissionInOrg(id, perm, orgId));

    // A log reader may also have an ordinary run/view/edit share. Elevate
    // only a current administrator of this organisation, using the same
    // direct/group rule as the organisation settings. A lookup failure
    // leaves the independently checked shares intact.
    return async function mayAdminister(user, userId, orgId, groupIds) {
        try {
            if (!await hasPermissionInOrg(userId, 'manage_automations', orgId)) return false;
            if (user.role === 'admin') return true;
            const { _evalOrgAdmin } = require('../auth/permissions');
            const groups = groupIds.length ? await getAccessGroups(groupIds) : [];
            return _evalOrgAdmin({ ...user, groups: groupIds }, groups, orgId);
        } catch (e) {
            return fallback('automation/access:admin', e, false);
        }
    };
}

/** @param {AccessLookups} [overrides] */
function makeAutomationAccess(overrides = {}) {
    const store = () => overrides.store || require('../stores/automationStore');
    const getUser = overrides.getUser || ((id) => require('../stores/userStore').getUser(id, { accessOnly: true }));
    const mayAdminister = adminCheck(overrides);

    /** Fresh membership for the library and its live indicators. */
    async function shareAudience(userId) {
        const user = await getUser(userId);
        if (!isActiveAccount(user) || !user.organizationId) return null;
        return { orgId: user.organizationId, groupIds: groupsOf(user) };
    }

    /** The caller's current admin scope, without falling back to individual shares. */
    async function administeredOrganisation(userId) {
        const user = await getUser(userId);
        if (!isActiveAccount(user) || !user.organizationId) return null;
        const orgId = user.organizationId;
        return await mayAdminister(user, userId, orgId, groupsOf(user)) ? orgId : null;
    }

    /** The organisation an automation belongs to: its own, else its owner's. */
    async function organisationOf(automation, ownerRow = undefined) {
        if (automation?.organizationId) return automation.organizationId;
        if (!automation?.userId) return null;
        const owner = ownerRow !== undefined ? ownerRow : await getUser(automation.userId).catch((e) => fallback('automation/access:organisationOf', e, null));
        return owner?.organizationId || null;
    }

    /**
     * The caller's role on an automation.
     *
     * @param {{ id?: any, userId?: any, organizationId?: any }|null} automation  a store row (rowToAutomation shape)
     * @param {string|null} userId
     * @param {{ session?: any }} [_opts]
     * @returns {Promise<{ role: 'owner'|'edit'|'view'|'run'|null, via: 'owner'|'admin'|'share'|null, runShare?: true }>}
     */
    async function roleFor(automation, userId, _opts = {}) {
        if (!automation || !userId) return NONE;
        if (automation.userId === userId) return { role: 'owner', via: 'owner' };
        try {
            const user = await getUser(userId);
            if (!isActiveAccount(user)) return NONE;
            const orgId = await organisationOf(automation);
            if (!orgId || user.organizationId !== orgId) return NONE;
            // A manager in another organisation has only their own shares
            // here. Resolve from stored roles, even for an old admin session.
            const groupIds = groupsOf(user);
            if (await mayAdminister(user, userId, orgId, groupIds)) return { role: 'owner', via: 'admin' };
            const shares = await store().listSharesForAutomation(automation.id, { userId, groupIds });
            const groups = new Set(groupIds);
            const mine = (shares || [])
                .filter(s => (s.principalType === 'user' && s.principalId === userId)
                    || (s.principalType === 'group' && groups.has(s.principalId)))
                .map(s => s.role);
            const role = strongestRole(mine);
            if (!role) return NONE;
            // `view` outranks `run` for reading but does not start runs: a run
            // share beside it keeps that right (mayStartRun).
            return role === 'view' && mine.includes('run') ? { role, via: 'share', runShare: true } : { role, via: 'share' };
        } catch (e) {
            log.warn(`[automation access] role lookup failed for ${automation.id} / ${userId}: ${/** @type {Error} */ (e).message}`);
            return NONE;
        }
    }

    /**
     * True when `user` may do what `need` asks on `automation`. `need` is a role
     * name, or 'start' for starting a run (mayStartRun).
     */
    async function canAccessAutomation(automation, user, need, opts = {}) {
        const userId = typeof user === 'string' ? user : user?.id;
        const access = await roleFor(automation, userId, opts);
        return need === 'start' ? mayStartRun(access) : roleSatisfies(access.role, need);
    }

    /**
     * May this caller start a run of the automation with this id (run it again)?
     * True, false, or null when the automation cannot be read. Asked of the
     * automation, the retry route's own gate, never of a run.
     */
    async function canStartById(automationId, userId, session = null) {
        const a = await Promise.resolve(store().getAutomation(automationId)).catch((e) => fallback('automation/access:canStartById', e, null));
        return a ? mayStartRun(await roleFor(a, userId, { session })) : null;
    }

    /**
     * Route helper: the caller's access, or `null` after answering 403. `need`
     * 'start' is starting a run (mayStartRun); a viewer gets runStartForbidden.
     *
     *   const access = await guard(req, res, a, 'edit'); if (!access) return;
     *
     * Writes the response itself rather than throwing, so handler-level tests
     * that resolve on res.json keep working. The body keeps the old
     * `{ error: 'Forbidden' }` and adds a code and the role that was needed.
     */
    async function guard(req, res, automation, need) {
        const userId = req?.session?.user?.id || null;
        const access = await roleFor(automation, userId, { session: req?.session || null });
        if (need === 'start' ? mayStartRun(access) : roleSatisfies(access.role, need)) return access;
        // 'start' (a run): a caller who can see it is told why, as a thrown 403.
        if (need === 'start' && access.role) throw runStartForbidden();
        res.status(403).json({ error: 'Forbidden', code: 'automation_forbidden', need: need === 'start' ? 'run' : need });
        return null;
    }

    /**
     * Route helper for a RUN: the caller's access to the automation behind it, or
     * `null` after answering 403.
     *
     *   'read'  view and up read every run; run-only reads the runs they started
     *   'act'   edit and up act on any run; run-only on the runs they started
     *   'edit'  edit and up only
     *
     * The person the run was made for (its owner at run time) keeps what they
     * always had, without a lookup: that was the whole rule before sharing.
     */
    async function runGuard(req, res, run, need) {
        const me = req.session.user.id;
        if (run.userId === me) return { role: 'owner', via: 'owner' };
        const a = await store().getAutomation(run.automationId).catch((e) => fallback('automation/access:runGuard', e, null));
        const acc = a ? await roleFor(a, me, { session: req.session }) : NONE;
        const ok = need === 'edit' ? roleSatisfies(acc.role, 'edit')
            : need === 'act' ? mayActOnRun(run, acc, me)
                : mayReadRun(run, acc, me);
        if (ok) return acc;
        res.status(403).json({ error: 'Forbidden', code: 'automation_forbidden', need: need === 'read' ? 'view' : 'edit' });
        return null;
    }

    return { shareAudience, roleFor, canAccessAutomation, canStartById, guard, runGuard, organisationOf, administeredOrganisation };
}

/**
 * The automation as THIS caller may see it, with their role on it.
 *
 *   myRole     'owner'|'edit'|'view'|'run' ('owner' for an org admin too)
 *   accessVia  'owner'|'admin'|'share'
 *   canStart   mayStartRun(access): may this caller start a run (Run now, run
 *              again)? The client reads this instead of re-deriving it from
 *              `myRole`, which cannot see a run share beside a view share.
 *
 * Anyone but the owner loses `builderSession` (the owner's own builder chat).
 * A run-only caller gets the TRIGGERS of the copy their run executes (the
 * live one when there is one: a run-only caller starts live runs) and nothing
 * else of the definition (`definitionRedacted: true`): enough to start it,
 * not the steps they were not given.
 */
function projectForViewer(automation, access) {
    if (!automation) return automation;
    const role = access?.role || null;
    const via = access?.via || null;
    const out = { ...automation, myRole: role, accessVia: via, canStart: mayStartRun(access) };
    delete out.runShare;
    if (via !== 'owner') {
        out.builderSession = null;
        delete out.createdFromChatId;
    }
    if (!roleSatisfies(role, 'view')) {
        // Run-only access includes a person's own history, never the most
        // recent test, lock or outcome belonging to another participant.
        delete out.draftTest;
        delete out.lastRunAt;
        delete out.lastStatus;
        delete out.runningInstanceId;
        delete out.runningStartedAt;
        delete out.attempts;
        const def = require('../core/automationRunner/definitionForRun')
            .definitionForRun(automation, { mode: 'live' }).definition || {};
        out.definition = {
            ...(def.trigger ? { trigger: def.trigger } : {}),
            ...(Array.isArray(def.triggers) ? { triggers: def.triggers } : {}),
        };
        out.definitionRedacted = true;
    }
    return out;
}

/** Did this person start the run (a button, a Test), or submit the form that did? */
function isOwnRun(run, userId) {
    return !!run && !!userId && (run.startedByUserId === userId || run.submittedByUserId === userId);
}

/**
 * May this caller read this run? `view` and up read every run of the automation;
 * `run` reads only their own runs (isOwnRun).
 */
function mayReadRun(run, access, userId) {
    if (!run || !access?.role) return false;
    if (roleSatisfies(access.role, 'view')) return true;
    return access.role === 'run' && isOwnRun(run, userId);
}

/** A participant can act on their own runs even if they also have a view share. */
function mayActOnRun(run, access, userId) {
    return roleSatisfies(access?.role, 'edit') || (mayStartRun(access) && isOwnRun(run, userId));
}

function runControls(run, access, userId) {
    return {
        canAct: mayActOnRun(run, access, userId),
        canConfirm: roleSatisfies(access?.role, 'edit'),
        canEdit: roleSatisfies(access?.role, 'edit'),
        canOpenEditor: roleSatisfies(access?.role, 'view'),
    };
}

const defaultAccess = makeAutomationAccess();

module.exports = {
    ROLES,
    NEEDS,
    RANK,
    roleSatisfies,
    mayStartRun,
    runStartForbidden,
    strongestRole,
    groupsOf,
    makeAutomationAccess,
    projectForViewer,
    mayReadRun,
    mayActOnRun,
    runControls,
    isOwnRun,
    canAccessAutomation: defaultAccess.canAccessAutomation,
    roleFor: defaultAccess.roleFor,
    shareAudience: defaultAccess.shareAudience,
};

/**
 * @typedef AutomationRow  the parts of a store row this module reads
 * @property {string} id
 * @property {string} [userId]
 * @property {string|null} [organizationId]  the automation's own organisation; falls back to its owner's
 */
