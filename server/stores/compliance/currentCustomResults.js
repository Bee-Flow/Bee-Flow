// @typecheck strict

const { fallback } = require('../../utils/bestEffort');

/** @typedef {{ regulation?: string, framework_code?: string, check_id?: string, run_at?: string | Date, evidence?: { custom_check_row_id?: string } }} Result */

/** @param {typeof import('../customFrameworkStore')} catalog @param {string} orgId @param {Set<string | undefined>} codes */
async function activeCustomItems(catalog, orgId, codes) {
    const frameworks = (await catalog.listFrameworks(orgId)).filter(fw => fw.status === 'active' && codes.has(fw.code));
    const groups = await Promise.all(frameworks.map(async fw => {
        const checks = await catalog.listChecks(orgId, fw.id);
        return checks.map(item => /** @type {const} */ ([item.id, {
            code: fw.code, checkId: catalog.customCheckId(fw.code, item.ref),
            changedAt: Math.max(new Date(fw.updated_at).getTime(), new Date(item.updated_at).getTime()),
        }]));
    }));
    return new Map(groups.flat());
}

/**
 * Historical reads keep their original rows. A current custom result must
 * belong to an active framework and to the same saved item definition.
 * @template {Result} Row
 * @param {string} orgId
 * @param {Row[]} rows
 * @returns {Promise<Row[]>}
 */
async function currentCustomResults(orgId, rows) {
    const codes = new Set(rows.filter(row => row.regulation === 'CUSTOM').map(row => row.framework_code));
    if (!codes.size) return rows;
    try {
        const catalog = require('../customFrameworkStore');
        const activeItems = await activeCustomItems(catalog, orgId, codes);
        return rows.filter(row => {
            if (row.regulation !== 'CUSTOM') return true;
            const id = row.evidence?.custom_check_row_id;
            const item = id ? activeItems.get(id) : null;
            return item && item.code === row.framework_code && item.checkId === row.check_id
                && new Date(row.run_at ?? '').getTime() >= item.changedAt;
        });
    } catch (error) {
        return fallback('complianceChecks:currentCustomResults', error, rows.filter(row => row.regulation !== 'CUSTOM'));
    }
}

module.exports = { currentCustomResults };
