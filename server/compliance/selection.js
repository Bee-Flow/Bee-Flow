// @typecheck strict

const registry = require('./registry');

/** @typedef {{ regulation?: string | null, frameworks?: readonly { regulation: string }[] }} CheckMapping */
/** @typedef {Set<string> & { scopeRevision?: string | null, scopeChangedAt?: Date | null }} Selection */

/**
 * One check can satisfy more than one framework. Always include the home
 * regulation, including legacy definitions that don't list it in their tags.
 * @param {CheckMapping} check
 */
function regulationsFor(check) {
    return new Set([check.regulation, ...(check.frameworks || []).map(f => f.regulation)]);
}

/**
 * @param {CheckMapping} check
 * @param {ReadonlySet<string>} active
 * @param {ReadonlySet<string> | null} [only]
 */
function includesCheck(check, active, only = null) {
    for (const reg of regulationsFor(check)) {
        if (reg && active.has(reg) && (!only || only.has(reg))) return true;
    }
    return false;
}

/**
 * @param {Record<string, any>} row
 * @param {CheckMapping} check
 * @param {ReadonlySet<string>} licensed
 */
function includesMeasurement(row, check, licensed) {
    return Array.isArray(row.measured_regulations)
        ? row.measured_regulations.some(reg => licensed.has(reg))
        : includesCheck(check, licensed);
}

/**
 * @param {Record<string, any>} row
 * @param {CheckMapping} check
 * @param {Selection} active
 */
function isCurrent(row, check, active) {
    return (row.scope_revision ?? null) === (active.scopeRevision ?? null)
        && includesCheck(check, active)
        && includesMeasurement(row, check, active)
        && mappedSourceActive(row, active);
}

/** @param {Record<string, any>} row @param {ReadonlySet<string>} active */
function mappedSourceActive(row, active) {
    const evidence = row.evidence;
    if (row.regulation !== 'CUSTOM' || evidence?.mode !== 'mapped' || !evidence.source_run_at) return true;
    const source = registry.get(evidence.satisfied_by);
    return !!source && includesCheck(source, active);
}

module.exports = { regulationsFor, includesCheck, includesMeasurement, isCurrent };
