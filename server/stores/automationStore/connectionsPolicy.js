// @typecheck strict
/**
 * Whose connections a shared or agent-called run uses (definition.runPolicy.
 * connections) is the OWNER's call. The routes refuse an editor that tries to
 * move it (automation/ownerOnlyFields.js); this is the same rule where every
 * writer passes, so a definition written by anything else (a project install or
 * upgrade, a stage prepare or compensate, an evolution rollback) cannot move it
 * either: such a write keeps the stored value. Even a writer acting AS the owner
 * (an evolution rollback, a package upgrade) keeps it: only a route that proved
 * the owner role may move it.
 */

'use strict';

/** @param {unknown} definition */
function modeOf(definition) {
    const policy = definition && typeof definition === 'object' && 'runPolicy' in definition && definition.runPolicy;
    return policy && typeof policy === 'object' && 'connections' in policy && policy.connections === 'caller' ? 'caller' : 'owner';
}

/**
 * `updates` with the stored connections mode put back unless `allowChange`
 * (passed only by a route that proved the owner role) is set.
 *
 * Read the previous definition from the same locked row as the revision
 * check. An earlier unprotected SELECT could put a stale policy back.
 * @param {{ definition_json?: unknown }|null|undefined} row
 * @param {import('./automations').AutomationUpdates} updates
 * @param {boolean} allowChange
 */
function keepConnectionsPolicy(row, updates, allowChange) {
    const next = updates?.definition;
    if (allowChange || !row || !next || typeof next !== 'object' || Array.isArray(next)) return updates;
    const stored = typeof row.definition_json === 'string' ? JSON.parse(row.definition_json) : row.definition_json;
    const keep = modeOf(stored);
    if (modeOf(next) === keep) return updates;
    /** @type {Record<string, unknown>} */
    const runPolicy = next.runPolicy && typeof next.runPolicy === 'object' ? { ...next.runPolicy } : {};
    if (keep === 'caller') runPolicy.connections = 'caller';
    else delete runPolicy.connections;
    /** @type {Record<string, unknown>} */
    const definition = { ...next, runPolicy };
    if (!Object.keys(runPolicy).length) delete definition.runPolicy;
    return { ...updates, definition };
}

module.exports = { keepConnectionsPolicy, modeOf };
