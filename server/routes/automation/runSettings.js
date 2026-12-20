// @typecheck strict
'use strict';
const { z } = require('../../utils/zod');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const automationStore = require('../../stores/automationStore');
const { incidentOptions, setIncidentHandler } = require('../../stores/automationStore/incidents');
const { sessionUser } = require('../../core/http/sessionUser');
const { bodyOf } = require('../../core/http/schemaParts');

const IncidentBody = bodyOf({ targetId: z.string().min(1).max(128).nullable() }, 'Choosing an incident handler');

/**
 * @param {import('express').Router} router
 * @param {ReturnType<typeof import('../../automation/access').makeAutomationAccess>} automationAccess
 */
function registerRunSettings(router, automationAccess) {
    /** @type {import('express').RequestHandler<{id:string}>} */
    const owner = async (req, res, next) => {
        const a = await automationStore.getAutomation(req.params.id);
        if (!a) throw new HttpError(404, 'not_found', 'Automation not found');
        if (!await automationAccess.guard(req, res, a, 'owner')) return;
        // A platform admin does not get to route someone else's incident to
        // a flow that uses that person's connections.
        if (a.userId !== sessionUser(req).id) throw new HttpError(403, 'owner_required', 'Only the owner can route incidents.');
        res.setHeader('Cache-Control', 'private, no-store');
        next();
    };

    router.get('/:id/incident-handler', owner, async (req, res) => {
        const options = await incidentOptions(req.params.id, sessionUser(req).id);
        if (!options) throw new HttpError(404, 'not_found', 'Automation not found');
        res.json(options);
    });
    router.put('/:id/incident-handler', owner, validate({ body: IncidentBody }), async (req, res) => {
        const userId = sessionUser(req).id;
        if (!await setIncidentHandler(req.params.id, userId, req.body.targetId)) {
            throw new HttpError(409, 'handler_unavailable', 'Choose an active manual automation you own in this organisation.');
        }
        res.json(await incidentOptions(req.params.id, userId));
    });

    const RetentionQuery = z.object({ days: z.coerce.number().int().min(7).max(365).default(7) });
    router.get('/:id/retention-preview', validate({ query: RetentionQuery }), async (req, res) => {
        const a = await automationStore.getAutomation(req.params.id);
        if (!a) throw new HttpError(404, 'not_found', 'Automation not found');
        if (!await automationAccess.guard(req, res, a, 'edit')) return;
        const { effectiveRetentionDays } = require('../../config/automationRetention');
        const days = effectiveRetentionDays(req.query.days);
        const impact = await require('../../stores/automationTestingStore').retentionImpact(a.id, days);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json({ days, ...impact });
    });
}

module.exports = { registerRunSettings };
