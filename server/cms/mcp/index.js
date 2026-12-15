// @typecheck strict
/**
 * CMS over MCP — the feature's entry point.
 *
 * Both token creation and the endpoint check the live switch on every request.
 *
 * The pieces are factories with injected collaborators; routes/mcpCms.js wires
 * the real ones (it may require routes/ and the access gate, this folder may not).
 */

'use strict';

const { settingValue } = require('../../config/serverSettings/current.mts');

const { createCmsMcp } = require('./dispatch');
const { createUploadTickets } = require('./uploadTickets');
const { createUploadReceiver } = require('./uploadReceiver');
const { createScreenshotRenderer } = require('./screenshot');
const { createAccessCheck } = require('./accessCheck');

function isEnabled() {
    return settingValue('CMS_MCP_ENABLED') === '1';
}

module.exports = { isEnabled, createCmsMcp, createUploadTickets, createUploadReceiver, createScreenshotRenderer, createAccessCheck };
