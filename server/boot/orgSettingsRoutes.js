// @typecheck strict
/**
 * The routes of an organisation's own settings, mounted by index.js in one place:
 *
 *   /api/org-privacy-shield        Privacy Shield settings (routes/orgPrivacyShield.js)
 *   /api/org-ai-context            conversation-memory settings (routes/orgAiContext.js)
 *   /api/org-memory                organisation memory (routes/orgMemory.js)
 *   /api/org-collab                co-editing notebooks and pages (routes/orgCollab.js)
 *   /api/org-automation-image-ai   showing images to AI in automations (routes/orgAutomationImageAi.mts)
 *   /api/org-rich-visuals          HTML visuals and MCP apps in chat (routes/orgRichVisuals.mts)
 *   /api/org-investigate           the organisation's Investigate limits and model routing, below the instance's
 *                                  RESEARCH_* values (routes/orgInvestigate.mts)
 *   /api/sandbox                   their sandbox proxy page, answered only on the SANDBOX_ORIGIN host, open (no
 *                                  session there; routes/sandboxFrame.mts)
 *   /api/org-integration-cache     storing integration responses at rest (routes/orgIntegrationCache.js)
 *   /api/org-azure-config          Azure / Microsoft 365 set-up (routes/orgAzureConfig.js)
 *   /api/org/drive-policy          which Nextcloud and OneDrive folders may appear in Documents (org admins;
 *                                  routes/orgDrivePolicy.mts)
 *   /api/drive-connections         a person's own connected folders inside that policy (routes/driveConnections.mts)
 *
 * Each router carries its own gates; the two drive routers also sit behind a session at the mount. No licence gate on
 * the drive routes: the built-in integrations are Community, and the administrator's control over which folders may
 * appear is a privacy control.
 */

'use strict';

/**
 * @param {import('express').Express} app
 * @param {{ requireAuthedUser: import('express').RequestHandler }} gates
 */
function mountOrgSettingsRoutes(app, { requireAuthedUser }) {
    app.use('/api/org-privacy-shield', require('../routes/orgPrivacyShield'));
    app.use('/api/org-ai-context', require('../routes/orgAiContext'));
    app.use('/api/org-memory', require('../routes/orgMemory'));
    app.use('/api/org-collab', require('../routes/orgCollab'));
    app.use('/api/org-automation-image-ai', require('../routes/orgAutomationImageAi.mts').orgAutomationImageAiRouter);
    app.use('/api/org-rich-visuals', require('../routes/orgRichVisuals.mts').orgRichVisualsRouter);
    app.use('/api/org-investigate', require('../routes/orgInvestigate.mts').orgInvestigateRouter);
    app.use('/api/sandbox', require('../routes/sandboxFrame.mts').sandboxFrameRouter);
    app.use('/api/org-integration-cache', require('../routes/orgIntegrationCache'));
    app.use('/api/org-azure-config', require('../routes/orgAzureConfig'));
    app.use('/api/org/drive-policy', requireAuthedUser, require('../routes/orgDrivePolicy.mts').orgDrivePolicyRouter);
    app.use('/api/drive-connections', requireAuthedUser, require('../routes/driveConnections.mts').driveConnectionsRouter);
}

module.exports = { mountOrgSettingsRoutes };
