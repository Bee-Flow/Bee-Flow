// @typecheck strict
'use strict';

const router = require('express').Router();
const { integrationsEnabled } = require('../auth/mcpAccess/eligibility');

// Check every request, including CMS uploads. Switching a server off leaves
// its tokens intact and returns 404 before any authentication or tool work.
/** @param {() => boolean} enabled @returns {import('express').RequestHandler} */
function whenEnabled(enabled) {
    return (_req, res, next) => {
        if (!enabled()) {
            res.status(404).end();
            return;
        }
        next();
    };
}

router.use('/studio', whenEnabled(require('../appStudio/mcpBuilder').isEnabled), require('./mcpStudio'));
router.use('/automations', whenEnabled(require('../automation/mcpBuilder').isEnabled), require('./mcpAutomations'));
router.use('/cms', whenEnabled(require('../cms/mcp').isEnabled), require('./mcpCms'));
router.use(whenEnabled(integrationsEnabled), require('./mcpServer'));

module.exports = router;
