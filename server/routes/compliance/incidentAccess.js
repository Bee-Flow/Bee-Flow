// @typecheck strict
const incidentStore = require('../../stores/incidentStore');
const frameworkPolicy = require('../../compliance/frameworkPolicy');

/** @param {{ kind?: unknown, regimes?: unknown } | null | undefined} incident */
function _isCra(incident) {
    if (!incident) return false;
    if (incident.kind === 'vulnerability') return true;
    const regimes = Array.isArray(incident.regimes) ? incident.regimes : [];
    return regimes.includes('CRA');
}

/**
 * The reporting register requires a CRA licence and is independent of automated checks.
 * @param {string} orgId
 */
async function _requireCra(/** @type {import('express').Request} */ req, orgId, /** @type {import('express').Response} */ res) {
    const licensed = await frameworkPolicy.licensedRegulations(orgId, { req });
    if (licensed.has('CRA')) return true;
    res.status(409).json({ error: 'framework_disabled', regulation: 'CRA', framework: 'cra' });
    return false;
}

// Check ownership before the licence so another organisation's ids stay
// indistinguishable from missing records. The register remains intact.
/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {string} orgId
 * @param {number} id
 */
async function _writableIncident(req, res, orgId, id) {
    const incident = id ? await incidentStore.getIncident(orgId, id) : null;
    if (!incident) {
        res.status(404).json({ error: 'not found' });
        return null;
    }
    if (_isCra(incident) && !(await _requireCra(req, orgId, res))) return null;
    return incident;
}

module.exports = { _isCra, _requireCra, _writableIncident };
