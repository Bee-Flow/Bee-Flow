// @typecheck
const log = require('../../telemetry/log');
const { describeColumns, renderTableLine, lookupToolParameters, usableColumns, profileFor, CHAT_MAX_LOOKUPS, LOOKUP_MAX_LIMIT, LOOKUP_GUIDANCE } = require('../dataEngine/tableLookup.mts');
const { scopeAppTarget } = require('./appGrantScope.mts');

/** Organisation datatable rows always live in Postgres (stores/datatableDbStore.js). */
const PG = Object.freeze({ dialect: 'pg' });

/** The one tool this module owns. */
const DATATABLE_QUERY_TOOL = 'datatable_query';

// ── Bounds ──────────────────────────────────────────────────────────
// Rows here land in the model's context window, so the caps are much tighter
// than the HTTP surface's (500 a page) or K8's (5000 a pass). A model that
// needs more than fifty rows to answer a question is doing analysis, which is
// what the automation datatable step is for.
const DEFAULT_ROW_LIMIT = 10;

const MAX_ROW_LIMIT = 50;

const MAX_QUERY_FILTERS = 10;

/**
 * Organisations probed when the asker belongs to several.
 *
 * The table lives in exactly one, so this is a lookup, not a widening: org
 * isolation is re-checked inside `gradeForPrincipal` for each attempt, and only
 * a `datatable_not_found` moves on to the next.
 */
const MAX_ORG_PROBES = 8;

/**
 * Columns never returned and never addressable, whatever a grant says.
 *
 * `created_by`/`updated_by` are a person's id; `org_id` is tenancy; `deleted_at`
 * is bookkeeping. None of them is knowledge, all of them are answers to
 * questions nobody asked the agent, and `created_by` in particular is the one
 * an unbounded filter would turn into a "who wrote in this table" oracle.
 * `id` is not in here — it is returned as `row_id`, which is what makes a
 * citation checkable — but it is not filterable or sortable either.
 */
const HIDDEN_COLUMNS = Object.freeze(new Set([
    'id', 'created_by', 'updated_by', 'org_id', 'deleted_at',
]));

/**
 * Everything this module talks to, injectable for tests.
 *
 * Lazily required (like `core/kb/sources/datatable.js`) so the module stays
 * loadable in the suites that stub the database — these pull in the pg pool.
 */
function _deps(deps = {}) {
    return {
        agentStore: deps.agentStore || require('../../stores/agentStore'),
        datatableDbStore: deps.datatableDbStore || require('../../stores/datatableDbStore'),
        resolveDatatableForStep: deps.resolveDatatableForStep
            || require('../automationRunner/datatableResolve').resolveDatatableForStep,
        queryCompiler: deps.queryCompiler || require('../dataEngine/queryCompiler'),
        accessFilter: deps.accessFilter || require('../dataEngine/accessFilter'),
        askerContext: deps.askerContext || require('../kb/askerContext').askerContext,
        applyShield: deps.applyShield || require('../kb/ingestPrivacy').applyShield,
        SHIELD_OUTCOME: deps.SHIELD_OUTCOME || require('../kb/ingestPrivacy').OUTCOME,
        userStore: deps.userStore || require('../../stores/userStore'),
        toolPolicy: deps.toolPolicy || require('../agentRuntime/toolPolicy'),
        renderRow: deps.renderRow || require('../kb/sources/datatable').renderRow,
        // An App Studio table (config.tools.appTables): decided by the app feature, which core
        // reaches through the feature registry (core may not require a feature).
        appTableTargetForAsker: deps.appTableTargetForAsker || ((/** @type {string} */ appId, /** @type {string} */ tableId, /** @type {Asker} */ asker) => require('../featureModules')
            .featureModule('appStudio/tableLookupTarget').appTableTargetForAsker(appId, tableId, asker)),
    };
}

/**
 * The grants, read off an agent config through the policy module's readers: the
 * organisation datatables and the App Studio tables in one map. An app table's
 * key is "<appId>/<tableId>"; a datatable id never holds a slash.
 */
function grantsOf(agentConfig, deps) {
    const tools = deps.toolPolicy.toolsConfigOf(agentConfig);
    const appTables = typeof deps.toolPolicy.appTableGrantsOf === 'function' ? deps.toolPolicy.appTableGrantsOf(tools) : {};
    const apps = Object.fromEntries(Object.entries(appTables).filter(([id]) => isAppTableId(id)));
    return { ...deps.toolPolicy.datatableGrantsOf(tools), ...apps };
}

/** Whether a granted id names an App Studio table ("<appId>/<tableId>"). */
function isAppTableId(id) {
    if (typeof id !== 'string') return false;
    const slash = id.indexOf('/');
    return slash > 0 && slash < id.length - 1 && slash === id.lastIndexOf('/');
}

/**
 * The asker, in the shape `resolveDatatableForStep` needs a principal in.
 *
 * `askerContext` for the org set and the groups — one resolver, and a failure
 * there NARROWS (empty set, no groups) rather than widening. It deliberately
 * carries no `orgRole`, so that one is read here: without it an org admin is
 * graded as an ordinary member and would be refused a table they can open in
 * the UI, which is the wrong kind of wrong — "as the asker" has to mean the
 * grade the asker actually holds, not a smaller one this path invented.
 *
 * A failed read is REPORTED, not swallowed. Both degradations point the same
 * way (no org → the table is not found; no orgRole → not an admin), so the
 * refusal that follows would look like the owner's fault. `identityError` is
 * what turns it back into an outage the resolver names.
 */
async function resolveAsker(userId, deps) {
    let orgIds = new Set();
    let userGroups = [];
    let orgRole = null;
    let homeOrgId = null;
    /** @type {string | null} */
    let identityError = null;

    try {
        const ctx = await deps.askerContext(userId);
        orgIds = ctx?.orgIds instanceof Set ? ctx.orgIds : new Set(ctx?.orgIds || []);
        userGroups = Array.isArray(ctx?.userGroups) ? ctx.userGroups : [];
    } catch (e) {
        identityError = `the organisations of the person asking could not be read (${/** @type {Error} */ (e).message})`;
    }
    try {
        const user = await deps.userStore.getUser(userId);
        orgRole = user?.orgRole || null;
        // Truthiness, not `!= null`: an org-less account holds the EMPTY STRING
        // (stores/user/users.js writes `organizationId || ''`), and passing ''
        // on as a tenant key is how a non-tenant becomes one.
        homeOrgId = user?.organizationId || null;
    } catch (e) {
        identityError = identityError || `the account of the person asking could not be read (${/** @type {Error} */ (e).message})`;
    }
    return { userId, orgIds, userGroups, orgRole, homeOrgId, identityError };
}

/**
 * Resolve one granted table for the asker, at viewer grade or better.
 *
 * The tenant is never guessed: each organisation the asker belongs to is tried
 * in turn and `gradeForPrincipal` re-checks org isolation inside every attempt.
 * Only "not found here" moves on — a refusal or an unreadable identity is the
 * answer, and trying the next org would just be asking the same question until
 * one says yes.
 */
async function resolveForAsker(datatableId, asker, deps) {
    const orgIds = [...(asker.orgIds || [])].filter(Boolean).slice(0, MAX_ORG_PROBES);
    const attempts = orgIds.length > 0 ? orgIds : [null];
    let lastErr = null;
    for (const orgId of attempts) {
        try {
            return await deps.resolveDatatableForStep(datatableId, {
                userId: asker.userId,
                orgId,
                userGroupIds: asker.userGroups,
                orgRole: asker.orgRole,
                userHomeOrgId: asker.homeOrgId,
                identityError: asker.identityError,
            }, { needed: 'viewer' });
        } catch (e) {
            lastErr = e;
            if (e && e.errorClass === 'datatable_not_found') continue;
            throw e;
        }
    }
    throw lastErr || new Error(`That table is not available (${datatableId}).`);
}

/** Every column a person declared, minus the ones nothing may ever read. */
function declaredColumnsOf(tableMeta) {
    return ((tableMeta && tableMeta.fields) || [])
        .map(f => f && f.key)
        .filter(k => typeof k === 'string' && k && !HIDDEN_COLUMNS.has(k));
}

/**
 * The columns this grant may read, in the TABLE's declared order.
 *
 * `'*'` (or an absent list) means every declared column: the owner picked the
 * table, and picking it plainly meant its contents. A picked list is
 * INTERSECTED with what the table declares, so a column that was renamed or
 * dropped since the grant was written narrows the answer instead of throwing —
 * and an empty result is a real state the caller has to refuse out loud, not a
 * table served whole.
 */
function grantedColumnsFor(grant, tableMeta) {
    const declared = declaredColumnsOf(tableMeta);
    if (grant && grant.columns === '*') return declared;
    const picked = new Set(Array.isArray(grant && grant.columns) ? grant.columns : []);
    return declared.filter(k => picked.has(k));
}

/**
 * Error classes that are an ANSWER about this asker and this table, as opposed
 * to a failure to find one out. `resolveDatatableForStep` draws exactly this
 * line itself — it is why `datatable_identity_unavailable` exists and is not
 * just another `datatable_forbidden`.
 */
const ANSWERED_REFUSALS = Object.freeze(new Set([
    'datatable_forbidden', 'datatable_not_found', 'datatable_no_org', 'datatable_no_columns',
    // The same two answers about an App Studio table (appStudio/tableLookupTarget.mts).
    'app_table_forbidden', 'app_table_not_found',
]));

/**
 * One granted table, resolved AS THE ASKER into a lookup target
 * (core/dataEngine/tableLookup.mts): the table, the asker's access predicate with
 * the grant's own narrowing, and the granted columns. Throws what the resolvers
 * throw: an answered refusal or an outage, told apart by `errorClass`.
 *
 * `scope:'own'` is ANDed OUTSIDE the table's own predicate, never instead of it:
 * the grant narrows what the asker may already see, and replacing the predicate
 * would hand them rows they created in a table they may not read at all.
 * @param {string} id
 * @param {DatatableGrant} grant
 * @param {Asker} asker
 * An app table's related and details tables are kept only when `grants` (all of this
 * assistant's grants) grant them too (./appGrantScope.mts).
 * @param {ReturnType<typeof _deps>} deps
 * @param {Record<string, DatatableGrant>} [grants]
 * @returns {Promise<{ table: { id: string, name: string, description: string }, target: import('../dataEngine/tableLookup.mts').LookupTarget, orgId: string | null }>}
 */
async function resolveGrantedTarget(id, grant, asker, deps, grants = { [id]: grant }) {
    let out;
    if (isAppTableId(id)) {
        const [appId, tableId] = id.split('/');
        const r = await deps.appTableTargetForAsker(appId, tableId, asker);
        out = { table: r.table, target: scopeAppTarget(r.target, appId, grant || {}, grants, asker.userId), orgId: r.orgId };
    } else {
        const { table, tableMeta, grade, scopeKey, orgId } = await resolveForAsker(id, asker, deps);
        const accessFilter = deps.accessFilter.compileAccessFilter(tableMeta, grade, { id: asker.userId }, 'read', PG);
        const name = table && table.name ? String(table.name) : 'Table';
        out = {
            table: { id, name, description: table && table.description ? String(table.description).slice(0, 200) : '' },
            target: {
                table: { id, name }, tableMeta, accessFilter, dialect: 'pg', columns: grantedColumnsFor(grant, tableMeta),
                query: (/** @type {string} */ sql, /** @type {unknown[]} */ params) => deps.datatableDbStore.query(scopeKey, scopeKey, sql, params),
            },
            orgId: orgId || null,
        };
    }
    if (grant.scope === 'own') {
        const f = out.target.accessFilter;
        out.target.accessFilter = { ...f, where: `(${f.where}) AND "created_by" = ?`, params: [...f.params, asker.userId] };
    }
    return out;
}

/**
 * One granted table, described for the model.
 *
 * Returns `{table}` when the asker can read it, `{refused:true}` when they
 * plainly cannot, and `{unavailable:true}` when we could not find out.
 *
 * The third case is the one worth having. A table dropped from the stack
 * because the database blinked leaves the agent answering the question from
 * its own head, confidently and without its source — the reassuring sentence
 * nobody verified. It is still not offered (offering a table we could not
 * resolve is worse), but the caller is told so it can say SOMETHING was
 * unreadable, without naming it.
 */
async function describeGrantedTable(datatableId, grant, asker, deps, grants = undefined) {
    let resolved;
    try {
        resolved = await resolveGrantedTarget(datatableId, grant, asker, deps, grants);
    } catch (e) {
        const answered = e && ANSWERED_REFUSALS.has(e.errorClass);
        if (!answered) {
            log.warn(`[DatatableTools] granted table ${datatableId} could not be checked: ${e && /** @type {Error} */ (e).message}`);
            return { unavailable: true };
        }
        return { refused: true };
    }
    const { table, target } = resolved;
    // Nothing readable is an ANSWER — the owner granted no columns — so it is a
    // refusal, not an outage. The executor says so in words if it is called.
    // Only the columns the asker's role may read count, and only those are
    // described: a field column rights hide is not named to the model either.
    const readable = usableColumns(target);
    if (readable.length === 0) return { refused: true };
    // A cached profile only: describing the tools never reads a table.
    // Read as this grant reads the table: an own-rows scope narrowed `target`'s access filter.
    const cached = target.profile ? await target.profile('cached', target).catch(() => ({ profile: null })) : { profile: null };
    return {
        table: {
            id: datatableId,
            name: table.name,
            description: table.description,
            scope: grant.scope,
            columns: describeColumns(target.tableMeta, readable, { ...target, profile: profileFor(cached.profile, readable) }),
        },
    };
}

/**
 * The tool definition for the tables the asker can actually read.
 * @param {Array<{ id: string, name: string, description?: string, scope?: string, columns: import('../dataEngine/tableLookup.mts').ColumnDescription[] }>} tables
 * @param {{ unavailable?: number }} [opts]
 */
function toolDefinitionFor(tables, { unavailable = 0 } = {}) {
    const lines = tables.map(t => renderTableLine({
        id: t.id, name: t.name, description: t.description, columns: t.columns,
        lines: [`returns: ${t.scope === 'own' ? 'only rows the person asking created' : 'every row the person asking may see'}`],
    })).join('\n');

    return {
        type: 'function',
        function: {
            name: DATATABLE_QUERY_TOOL,
            description: 'Look facts up in one of this assistant\'s data tables. '
                + 'Read-only and LIVE: it reads the table as it is right now, as the person you are '
                + 'talking to — so it can return fewer rows for one colleague than for another, and '
                + 'that is correct. Use it for exact facts that live in a table (a price, a status, a '
                + 'contact, a record), not for prose — the knowledge base is for prose.\n\n'
                + `Tables you may read:\n${lines}\n\n`
                + (unavailable > 0
                    ? `NOTE: ${unavailable} further table(s) this assistant has could not be reached just now. `
                        + 'If your answer would have depended on one, say that a source could not be checked '
                        + 'rather than answering as though it had been.\n\n'
                    : '')
                + 'How to look up: put the distinctive words in `search` (all must appear, any order, word '
                + 'starts; "word search" columns are fastest), or filter an "indexed" column with eq. For many '
                + 'items at once use `lookups` (one call, each with its own search or filters). Ask only the '
                + '`fields` you need. When `total` is more than returned, add a word or a filter rather than '
                + 'paging. `distinct` lists the values a column holds. Only the columns listed above can be '
                + 'used (and <relation>.<column> in a filter); created_at and updated_at can be used for ordering and date filters too. '
                + LOOKUP_GUIDANCE,
            parameters: lookupToolParameters({
                idParam: 'datatable_id', ids: tables.map(t => t.id),
                maxLookups: CHAT_MAX_LOOKUPS, maxLimit: MAX_ROW_LIMIT, lookupMaxLimit: LOOKUP_MAX_LIMIT,
            }),
        },
    };
}

/**
 * `[]` or one `datatable_query` definition, for THIS asker and THIS agent.
 *
 * Never throws and never rejects: it is called from inside `getIntegrationTools`,
 * where an exception costs the agent its entire toolbelt — a datatable that
 * cannot be resolved must cost it one tool, not all of them.
 * @param {{ userId?: string, agentConfig?: any, deps?: Record<string, any> }} [opts]
 */
async function buildDatatableTools({ userId, agentConfig, deps: injected } = {}) {
    try {
        const deps = _deps(injected);
        const grants = grantsOf(agentConfig, deps);
        const ids = Object.keys(grants);
        if (!userId || ids.length === 0) return [];

        const asker = await resolveAsker(userId, deps);
        const tables = [];
        let unavailable = 0;
        for (const id of ids) {
            const described = await describeGrantedTable(id, grants[id], asker, deps, grants);
            if (described && described.table) tables.push(described.table);
            else if (described && described.unavailable) unavailable += 1;
        }
        // No readable table means no tool — an enum with nothing in it is not a
        // tool, and offering a table we could not resolve is worse than not
        // offering one. The outage is in the log either way.
        if (tables.length === 0) return [];
        return [toolDefinitionFor(tables, { unavailable })];
    } catch (e) {
        log.warn('[DatatableTools] datatable_query not offered:', e && /** @type {Error} */ (e).message);
        return [];
    }
}

module.exports = { DATATABLE_QUERY_TOOL, DEFAULT_ROW_LIMIT, MAX_ROW_LIMIT, MAX_QUERY_FILTERS, MAX_ORG_PROBES, HIDDEN_COLUMNS, _deps, grantsOf, isAppTableId, resolveAsker, resolveForAsker, resolveGrantedTarget, declaredColumnsOf, grantedColumnsFor, describeGrantedTable, toolDefinitionFor, buildDatatableTools };

/** @typedef {Awaited<ReturnType<typeof resolveAsker>>} Asker */
/** @typedef {ReturnType<typeof import('../agentRuntime/toolPolicy').datatableGrantsOf>[string]} DatatableGrant */
