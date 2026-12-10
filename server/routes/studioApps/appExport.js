// @typecheck strict

const express = require('express');
const { exportStudioApp } = require('../../appStudio/appExport');
const { requireAuth } = require('../../auth/permissions');
const { requireManageApps, gateOwnedApp } = require('./access');

const router = express.Router();

/** Export the app's design and table schemas as an importable archive with empty tables. */
router.get('/:id/export', requireAuth, requireManageApps, gateOwnedApp, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const { envelope, filename, warnings, errors, ok } = await exportStudioApp(res.locals.ownedApp);
    if (!ok) return res.status(422).json({ error: 'The app could not be exported', code: 'invalid_app_design', details: errors });
    return res.json({ envelope, filename, warnings });
});

module.exports = router;
