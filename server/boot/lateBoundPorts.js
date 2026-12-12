// @typecheck strict
/**
 * Late-bound ports: several lower modules call back into a higher one through a
 * setter instead of a require, to keep the import graph acyclic. The higher
 * module registers itself when it loads, but nothing guarantees it loads before
 * the first call. Registering lazy wrappers here, at boot, removes that
 * load-order dependency: the target loads on first use.
 *
 *   core/tools/automationExecutorPort.js   <- core/automationRunner.js
 *   core/privacy/customTypes/registry.js   <- core/privacy/orgShield.js
 *   stores/configStore.js (legacy secrets) <- stores/integrationConnectionStore.js
 *   stores/user/billingPorts.js            <- core/entitlements/planEntitlements.js, services/trialService.js
 *   stores/user/seatSyncPort.js            <- services/stripeService.js
 *   core/kb/embeddingMigration.js (retry)  <- core/kb/sources/index.js
 *   stores/agent/conversationStatePort.js  <- core/dlp/dlpRunner.js
 *   stores/resourceSyncPort.js             <- services/githubSyncService.js
 *   stores/studioAppData/modelSaveGate.js  <- appStudio/goLive/modelGate.mts (the check of a model save),
 *                                             appStudio/code/rebuildAfterModel.mts (the code build after it)
 *   appStudio/goLive/secondPerson.mts      <- appStudio/appBuilderRole.mts (who may be the second person)
 *   appStudio/mcpOwnerOnly.mts             <- routes/studioApps/access.js (may this person build apps)
 *   appStudio/goLive/impact.mts            <- appStudio/dataModelImpact.mts ("What changes": the data model section)
 *   stores/studioAppData/migrationGuard.mts <- appStudio/goLive/migrationGuard.mts (row guard, restore points)
 */

'use strict';

require('../core/tools/automationExecutorPort')
    .setAutomationExecutor((...args) => require('../core/automationRunner').executeAutomation(...args));
require('../core/privacy/customTypes/registry')
    .setOrgShieldResolver((/** @type {string} */ orgId) => require('../core/privacy/orgShield').resolveOrgShield(orgId));
require('../stores/configStore')
    .setLegacySecretResolver((/** @type {string} */ key) => require('../stores/integrationConnectionStore').getLegacySecretValue(key));
require('../stores/user/billingPorts')
    .setApplyPlanToOrg((...args) => require('../core/entitlements/planEntitlements').applyPlanToOrg(...args));
require('../stores/user/billingPorts')
    .setMaybeAutoGrantOrgTrial((orgId) => require('../services/trialService').maybeAutoGrantOrgTrial(orgId));
require('../stores/user/seatSyncPort')
    .setSeatSync((orgId) => require('../services/stripeService').syncSeatQuantityForOrg(orgId));
require('../core/kb/embeddingMigration')
    .setSourceSync((...args) => require('../core/kb/sources').syncSource(...args));
require('../stores/agent/conversationStatePort')
    .setConversationStateCleaner((conversationId) => require('../core/dlp/dlpRunner').clearConversationState(conversationId));
require('../stores/resourceSyncPort')
    .setAutoSyncResource((orgId, resourceType, resourceId, action) => require('../services/githubSyncService').autoSyncResource(orgId, resourceType, resourceId, action));
// The check of a model save, and after its commit the code build the new model asks for (appStudio/code/rebuildAfterModel.mts).
require('../stores/studioAppData/modelSaveGate')
    .setModelSaveGate((input) => require('../appStudio/code/rebuildAfterModel.mts').withCodeRebuild(input, (checked) => require('../appStudio/goLive/modelGate.mts').checkModelSave(/** @type {import('../appStudio/goLive/modelGate.mts').ModelSaveInput} */ (/** @type {unknown} */ (checked)))));
require('../appStudio/goLive/secondPerson.mts')
    .setAppBuilderResolver((app) => require('../appStudio/appBuilderRole.mts').appBuilderIds(app, undefined, {
        mayBuild: (userId) => require('../routes/studioApps/access').canBuildApps(userId),
    }));
// Over MCP too, the builder role holds only while its person may build apps.
require('../appStudio/mcpOwnerOnly.mts').setMayBuildApps((userId) => require('../routes/studioApps/access').canBuildApps(userId));
require('../appStudio/goLive/impact.mts')
    .registerImpactSection('dataModel', (input) => require('../appStudio/dataModelImpact.mts').dataModelSection(input));
require('../stores/studioAppData/migrationGuard.mts')
    .setMigrationGuard((input) => require('../appStudio/goLive/migrationGuard.mts').guardMigration(/** @type {import('../appStudio/goLive/migrationGuard.mts').GuardInput} */ (/** @type {unknown} */ (input))));
