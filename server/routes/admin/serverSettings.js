// @typecheck strict
'use strict';

const express = require('express');
const { requireSuperAdmin } = require('../../auth/permissions');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const settings = require('../../stores/serverSettings.mts');

const Change = z.object({
    name: z.string().min(1).max(128),
    value: z.number().nullable(),
}).strict();

const Edit = z.object({
    revision: z.number().int().nonnegative(),
    changes: z.array(Change).min(1).max(1000)
        .refine(settings.validChanges, 'Choose each editable setting once and use a value within its range.'),
}).strict();

const router = express.Router();
router.get('/', requireSuperAdmin, async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(await settings.readSettings());
});

router.patch('/', requireSuperAdmin, validate({ body: Edit }), async (req, res) => {
    const result = await settings.saveSettings(req.body, req.session.user?.id);
    res.set('Cache-Control', 'no-store').json(result);
});

module.exports = router;
