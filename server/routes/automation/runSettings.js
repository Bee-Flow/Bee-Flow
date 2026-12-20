// @typecheck strict
'use strict';
const { z } = require('../../utils/zod');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const automationStore = require('../../stores/automationStore');

/**
 * @param {import('express').Router} router
 * @param {ReturnType<typeof import('../../automation/access').makeAutomationAccess>} automationAccess
 */
function registerRunSettings(router, automationAccess) {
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
