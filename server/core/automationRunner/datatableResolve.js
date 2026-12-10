// @typecheck
/**
 * "Which table is this step allowed to touch, and as what?" — resolved ONCE,
 * for every step type that names a datatable.
 *
 * Extracted from `execDatatable` when the http_request step's "remember answers
 * in a table" tick became a second caller. Two copies of this would be two
 * copies of a tenancy decision and an authorisation decision, and the copy that
 * drifts is the one nobody is looking at.
 *
 * ── THE THREE REFUSALS IT CARRIES ───────────────────────────────────
 *
 * 1. IT NEVER GUESSES A TENANT. The table is looked for in the run's
 *    ORGANISATION and then in the owner's PERSONAL scope — the two scopes the
 *    author could have created it in, and nowhere else. Never globally and then
 *    checked afterwards: a shared, writable resource keyed on a guess is how
 *    rows end up in the wrong tenant.
 *
 * 2. IT NEVER TRUSTS A GRADE FROM A PREVIOUS RUN. The grade is recomputed from
 *    the table row and its grants on every call, for the same reason execAi
 *    re-checks the tool catalogue: a grant revoked yesterday must stop working
 *    today.
 *
 * 3. IT NEVER REPORTS AN OUTAGE AS A REFUSAL. When the run's identity could not
 *    be read (`ctx.identityError`), an ORG table fails with
 *    `datatable_identity_unavailable` rather than `datatable_forbidden`: an
 *    unresolved orgRole degrades to "not an admin" and an unresolved group list
 *    to "in no group", so the honest-looking answer blames the author for a
 *    lookup failure on an automation that worked yesterday. A personal table is
 *    unaffected — its rule is "you are the account", which needs neither.
 */

'use strict';

/** A step-level failure in the shape the runner's on_error branches match on. */
function fail(message, errorClass) {
    const e = /** @type {Error & { errorClass?: unknown }} */ (new Error(message));
    e.errorClass = errorClass;
    return e;
}

/**
 * A personal table is the owner's own data. On zero-knowledge encryption background work reaches it only when its
 * owner allowed automations (the escrow of their own data scope, security/scopeMembership.mts); without it the run
 * stops here, before anything is read or written. Every other tier keeps access, so nothing is asked there.
 * @param {string} userId @param {{ orgId?: string | null, userHomeOrgId?: string | null }} ctx @param {string} tableName
 */
async function assertPersonalDataReachable(userId, ctx, tableName) {
    const { resolvePolicy } = require('../../stores/encryptionPolicy');
    const orgId = ctx.userHomeOrgId || ctx.orgId || null;
    if ((await resolvePolicy(orgId)).tier !== 'zk') return;
    const { assertScopeReachable } = require('../../security/scopeMembership.mts');
    const { AUTOMATIONS_OFF } = require('../../security/scopeKeyRing.mts');
    try {
        await assertScopeReachable({ type: 'ud', id: userId, orgId });
    } catch (err) {
        if (/** @type {{ code?: unknown }} */ (err)?.code !== AUTOMATIONS_OFF) throw err;
        throw fail(
            `Automations are off for your personal data, so this automation cannot use the datatable "${tableName}". Turn on "Allow automations" in your security settings, or run it while you are signed in.`,
            AUTOMATIONS_OFF,
        );
    }
}

/**
 * Resolve a datatable for a step, at or above `needed` grade.
 *
 * @param {string} datatableId
 * @param {{ userId?: string | null, orgId?: string | null, userHomeOrgId?: string | null, orgRole?: string | null,
 *   userGroupIds?: string[], identityError?: string | null }} ctx  the run context, as far as it is read here
 * @param {{ needed?: 'viewer'|'editor'|'owner', requireColumns?: boolean }} [opts]  `needed` is the minimum
 *   grade, default 'viewer'. `requireColumns`: also load the table descriptor and
 *   fail with `datatable_no_columns` when there is none. Default true — every
 *   caller so far needs it, and a caller that forgot would compile against
 *   `undefined`.
 * @returns {Promise<{table, scope, scopeKey, orgId, grade, meta, tableMeta, declared:Set<string>}>}
 * @throws  an Error carrying `errorClass`
 */
async function resolveDatatableForStep(datatableId, ctx, { needed = 'viewer', requireColumns = true } = {}) {
    // Required lazily: the runner must stay loadable in the suites that stub the
    // database, and these pull in the pg pool.
    const datatableStore = require('../../stores/datatableStore');
    const datatableDbStore = require('../../stores/datatableDbStore');
    const { gradeForPrincipal, gradeAtLeast, synthesizeAccess } = require('../../auth/datatableAccess');

    // ── the tenant, never guessed ───────────────────────────────────
    const scopes = [];
    if (ctx.orgId) scopes.push(datatableStore.orgScope(ctx.orgId));
    if (ctx.userId) scopes.push(datatableStore.userScope(ctx.userId));
    if (!scopes.length) {
        throw fail(
            'This automation has neither an organisation nor an account, so it cannot use a datatable.',
            'datatable_no_org',
        );
    }

    let table = null;
    let scope = null;
    for (const s of scopes) {
        table = await datatableStore.getDatatable(datatableId, s);
        if (table) { scope = s; break; }
    }
    if (!table) {
        throw fail(
            `That datatable is not available to this automation (${datatableId}).`,
            'datatable_not_found',
        );
    }

    // ── the grade, resolved fresh every run ─────────────────────────
    if (scope.kind === 'org' && ctx.identityError) {
        throw fail(
            `Could not read who this automation runs as, so access to "${table.name}" cannot be decided (${ctx.identityError}).`,
            'datatable_identity_unavailable',
        );
    }
    const grants = await datatableStore.listGrants(table.id);
    const principal = {
        userId: ctx.userId,
        orgId: ctx.orgId,
        organizationId: ctx.userHomeOrgId || null,
        orgRole: ctx.orgRole || null,
        groupIds: Array.isArray(ctx.userGroupIds) ? ctx.userGroupIds : [],
    };
    const grade = gradeForPrincipal(table, grants, principal);
    if (!grade || !gradeAtLeast(grade, needed)) {
        throw fail(
            `This automation may not ${needed === 'viewer' ? 'read' : 'write to'} the datatable "${table.name}".`,
            'datatable_forbidden',
        );
    }

    if (scope.kind === 'user') await assertPersonalDataReachable(scope.id, ctx, table.name);

    let meta = null;
    if (requireColumns) {
        meta = await datatableStore.getTableMeta(scope, table.id);
        if (!meta) throw fail(`The datatable "${table.name}" has no columns yet.`, 'datatable_no_columns');
    }

    return {
        table,
        scope,
        scopeKey: datatableDbStore.scopeKey(scope),
        // The org this table belongs to — NULL for a personal one, and never
        // ctx.orgId: a personal table found in the user scope has no org, and
        // stamping the run's org onto its rows would be a lie the access filter
        // then has to live with.
        orgId: table.organizationId || null,
        grade,
        meta,
        tableMeta: meta ? { ...meta, access: synthesizeAccess(table) } : null,
        declared: new Set(((meta && meta.fields) || []).map(f => f && f.key)),
    };
}

module.exports = { resolveDatatableForStep, _fail: fail };

/** @typedef {NonNullable<ReturnType<typeof import('../../stores/datatableStore/rowMappers').rowToDatatable>>} DatatableRow */

/** @typedef {NonNullable<Awaited<ReturnType<typeof import('../../stores/datatableStore/datatables').getTableMeta>>>} DatatableMeta */

/** @typedef {Awaited<ReturnType<typeof resolveDatatableForStep>>} ResolvedDatatable */
