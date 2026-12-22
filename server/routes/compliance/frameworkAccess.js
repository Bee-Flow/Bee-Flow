// @typecheck strict

const { FrameworkAccessError } = require('../../compliance/frameworkPolicyErrors');

/** @param {string} orgId @param {import('express').Request} req */
function loadLicensedRegulations(orgId, req) {
    return require('../../compliance/frameworkPolicy').licensedRegulations(orgId, { req });
}

/** @param {string} regulation @param {(req: import('express').Request) => Promise<string | null>} resolveOrg */
function frameworkLicenceGuard(regulation, resolveOrg) {
    /** @type {import('express').RequestHandler} */
    return async (req, res, next) => {
        try {
            const orgId = await resolveOrg(req);
            if (!orgId) return res.status(403).json({ error: 'no_organisation' });
            if (!(await loadLicensedRegulations(orgId, req)).has(regulation)) throw new FrameworkAccessError(regulation);
            next();
        } catch (error) {
            if (error?.status && error.body) return res.status(error.status).json(error.body);
            next(error);
        }
    };
}

module.exports = { FrameworkAccessError, frameworkLicenceGuard, loadLicensedRegulations };
