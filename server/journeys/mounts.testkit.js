// @typecheck
/** @typedef {import('express').RequestHandler} Handler */

/**
 * The mounts a journey can ask for: each is the path and the middleware chain
 * of one `app.use(...)` line of server/index.js (named in the comment), built
 * lazily so a journey loads only the routers it uses.
 *
 * @type {Record<string, () => Array<[string, ...Handler[]]>>}
 */
const MOUNTS = {
    // index.js: app.use('/auth', authRouter)
    auth: () => [['/auth', require('../auth/router')]],
    // index.js: app.use('/agents/memory', memoryRouter); app.use('/agents', requireTraining('agents'), agentsRouter)
    agents: () => {
        const { requireTraining } = require('../learning/requireTraining');
        return [
            ['/agents/memory', require('../routes/memory')],
            ['/agents', requireTraining('agents'), require('../routes/agents').router],
        ];
    },
    // index.js: app.use('/api/usage', _advUsagePrefixGate, require('./routes/usage'))
    usage: () => [['/api/usage', require('../routes/usage')]],
    // index.js: app.use('/api/kb', requireTraining('knowledge'), require('./routes/knowledgeBases'))
    kb: () => {
        const { requireTraining } = require('../learning/requireTraining');
        return [['/api/kb', requireTraining('knowledge'), require('../routes/knowledgeBases')]];
    },
    // index.js: app.use('/api/automation', requireModule('automation'), requireLicenseFeature('automations'), requireTraining('automations'), require('./routes/automation'))
    automation: () => {
        const { requireModule } = require('../modules');
        const { requireFeature } = require('../license/middleware');
        const { requireTraining } = require('../learning/requireTraining');
        return [['/api/automation', requireModule('automation'), requireFeature('automations'), requireTraining('automations'), require('../routes/automation')]];
    },
    // index.js: app.use('/api/datatables', requireModule('automation'), requireAuthedUser, requireLicenseFeature('automations'), requireTraining('datatables'), require('./routes/datatables'))
    datatables: () => {
        const { requireModule } = require('../modules');
        const { requireAuth } = require('../auth');
        const { requireFeature } = require('../license/middleware');
        const { requireTraining } = require('../learning/requireTraining');
        return [['/api/datatables', requireModule('automation'), requireAuth, requireFeature('automations'), requireTraining('datatables'), require('../routes/datatables')]];
    },
    // index.js: the five app.use('/api/studio-apps', requireModule('apps'), requireCapability('app_studio'), ...) lines
    studioApps: () => {
        const { requireModule } = require('../modules');
        const { requireCapability } = require('../core/entitlements/entitlements');
        const { requireTraining } = require('../learning/requireTraining');
        const gate = () => [requireModule('apps'), requireCapability('app_studio')];
        return [
            ['/api/studio-apps', ...gate(), require('../routes/studioAppUsage')],
            ['/api/studio-apps', ...gate(), requireTraining('apps'), require('../routes/studioApps')],
            ['/api/studio-apps', ...gate(), require('../routes/studioAppsRun')],
            ['/api/studio-apps', ...gate(), require('../routes/studioAppData')],
        ];
    },
    // index.js: app.use('/api/projects', requireModule('projects'), requireAuthedUser, requireCapability('projects'), projectFeatureGate, require('./routes/projects'))
    projects: () => {
        const { requireModule } = require('../modules');
        const { requireAuth } = require('../auth');
        const { requireCapability } = require('../core/entitlements/entitlements');
        const { featureGate } = require('../boot/featureGate');
        return [['/api/projects', requireModule('projects'), requireAuth, requireCapability('projects'), featureGate('projects', 'Projects'), require('../routes/projects')]];
    },
    // index.js and boot/orgSettingsRoutes.js mount these separately. Only the
    // Compliance routes require an enabled module and the hub capability.
    compliance: () => {
        const { requireModule } = require('../modules');
        const { requireCapability } = require('../core/entitlements/entitlements');
        return [['/api/compliance', requireModule('compliance'), requireCapability('compliance_hub_gdpr'), require('../routes/compliance')]];
    },
    orgShield: () => [['/api/org-privacy-shield', require('../routes/orgPrivacyShield')]],
    // index.js: app.use('/api/dsr', requireModule('compliance'), require('./routes/dsr'))
    dsr: () => {
        const { requireModule } = require('../modules');
        return [['/api/dsr', requireModule('compliance'), require('../routes/dsr')]];
    },
    // index.js: app.use('/api/license', require('./routes/license'))
    license: () => [['/api/license', require('../routes/license')]],
    // index.js: app.use('/api/documents', require('./routes/documents'))
    documents: () => [['/api/documents', require('../routes/documents')]],
    // index.js: app.use('/api/webpages', requireModule('webpages'), requireCapability('webpages'), requireTraining('webpages'), require('./routes/webpages'))
    webpages: () => {
        const { requireModule } = require('../modules');
        const { requireCapability } = require('../core/entitlements/entitlements');
        const { requireTraining } = require('../learning/requireTraining');
        return [['/api/webpages', requireModule('webpages'), requireCapability('webpages'), requireTraining('webpages'), require('../routes/webpages')]];
    },
    // index.js: app.use('/api/notifications', require('./routes/notifications'))
    notifications: () => [['/api/notifications', require('../routes/notifications')]],
};

module.exports = { MOUNTS };
