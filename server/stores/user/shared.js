// @typecheck strict
// Shared user-store helpers: the dynamic-UPDATE builder and tolerant JSON
// parsing. `parseJSON` is re-exported so the eight user-store modules that
// already import it from here keep one import line.
const { parseJSONObject: parseJSON } = require('../lib/json');
const { buildUpdate } = require('../lib/sqlBuilder');

// ── Dynamic UPDATE helper ─────────────────────────────
// PG has no COALESCE(?, col) trick so we build SET clauses dynamically.
// The eight user-store modules call this by its own name; the building itself
// is stores/lib/sqlBuilder.js, which this signature was the blueprint for.
/**
 * @param {string} table
 * @param {string} id
 * @param {Record<string, unknown>} updates
 * @param {Record<string, import('../lib/sqlBuilder').ColumnSpec>} columnMapping
 * @param {string} [whereCol]
 */
function dynamicUpdate(table, id, updates, columnMapping, whereCol = 'id') {
    return buildUpdate({
        table,
        updates,
        columnMap: columnMapping,
        where: [{ col: whereCol, value: id }],
        quoteCols: true,
    });
}


/**
 * A literal for a LIKE pattern: `_` and `%` in an org id are wildcards unless
 * escaped, and org ids are slugs, so `org_acme_%` also matched `org_acme-corp_…`.
 * @param {string} text
 * @returns {string}
 */
function escapeLike(text) {
    return String(text).replace(/[\\%_]/g, '\\$&');
}

// A malformed or empty membership must never broaden a grant query.
/** @param {unknown} values */
function grantIds(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter(id => typeof id === 'string' && id.length))];
}

/**
 * A whole users row as getUser and getUserByEmail hand it out: the JSON columns parsed, the counters defaulted, and
 * the account language under the name its readers use (updateUser writes preferredLocale to preferred_locale).
 * @template {Record<string, any>} T
 * @param {T} u
 */
function userOfRow(u) {
    return {
        ...u, groups: parseJSON(u.groups, []), appPassword: parseJSON(u.appPassword, u.appPassword),
        masterWrappedDEK: parseJSON(u.masterWrappedDEK, u.masterWrappedDEK), wrappedDEK: parseJSON(u.wrappedDEK, u.wrappedDEK),
        recoveryWrappedDEK: parseJSON(u.recoveryWrappedDEK, u.recoveryWrappedDEK),
        dekUnwrapFailures: u.dekUnwrapFailures || 0, ssoEncryptionSetup: u.ssoEncryptionSetup || 0,
        recoveryUnwrapFailures: u.recoveryUnwrapFailures || 0,
        passwordResetRequired: u.passwordResetRequired || 0,
        preferredLocale: u.preferred_locale ?? null,
    };
}

module.exports = { userOfRow, dynamicUpdate, parseJSON, escapeLike, grantIds };
