// @typecheck strict
const router = require('express').Router();
const { requireAuth, requirePermission } = require('../../auth/permissions');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const policy = require('../../compliance/frameworkPolicy');
const { HttpError } = require('../../core/http/errors');
const { controlScope } = require('./controlsAccess');

const NoQuery = z.object({}).strict();
const ControlsBody = z.object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    enabled: z.boolean(),
    frameworks: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.boolean()).optional(),
}).strict();

const guard = [requireAuth, requirePermission('admin_compliance')];

/** @param {import('express').Response} res @param {import('express').NextFunction} next @param {unknown} e */
function sendControlError(res, next, e) {
    if (e instanceof HttpError && e.status === 409) return res.status(409).json({ error: e.code });
    if (e instanceof policy.FrameworkLockedError || e instanceof policy.EntitlementsUnavailableError
        || e instanceof policy.UnknownFrameworkError) return res.status(e.status).json(e.body);
    return next(e);
}

router.get('/controls', ...guard, validate({ query: NoQuery }), async (req, res, next) => {
    try {
        const scope = await controlScope(req);
        if (!scope) return res.status(403).json({ error: 'no_organisation' });
        res.set('Cache-Control', 'private, no-store');
        return res.json(await policy.getControls(scope.orgId, req, scope.canManage));
    } catch (e) {
        return sendControlError(res, next, e);
    }
});

router.put('/controls', ...guard, validate({ query: NoQuery, body: ControlsBody }), async (req, res, next) => {
    try {
        const scope = await controlScope(req);
        if (!scope?.canManage) return res.status(403).json({ error: 'forbidden' });
        res.set('Cache-Control', 'private, no-store');
        return res.json(await policy.updateControls(scope.orgId, req, req.body, scope.actorId));
    } catch (e) {
        return sendControlError(res, next, e);
    }
});

module.exports = router;
