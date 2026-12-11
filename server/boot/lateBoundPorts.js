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
 *   stores/scopeMembershipPort.js          <- security/scopeMembership.mts
 *   stores/user/escrowMovePort.js          <- auth/escrowDekMove.mts
 *   stores/storage/sealedObjectPort.mts    <- security/scopeSeal.mts (sealed storage objects)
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
require('../stores/scopeMembershipPort').setScopeMembership({
    createScopeFor: (scope) => require('../security/scopeMembership.mts').createScopeFor(scope),
    syncProjectScope: (projectId) => require('../security/scopeMembership.mts').syncProjectScope(projectId),
    syncAppScope: (appId) => require('../security/scopeMembership.mts').syncAppScope(appId),
});
require('../stores/user/escrowMovePort')
    .setRewrapForMove((existing, next) => require('../auth/escrowDekMove.mts').rewrapForMove(existing, next));
// Storage objects sealed under a scope key (stores/storage/sealedObjects.mts), bound to the object key.
require('../stores/storage/sealedObjectPort.mts').setSealedObjectCodec({
    seal: (scope, key, plaintext) => require('../security/scopeSeal.mts').sealBytesForScope(scope, { purpose: 'storage.object', bindings: [key], plaintext }),
    open: (key, stored) => require('../security/scopeSeal.mts').openBytesForScope(stored, { purpose: 'storage.object', bindings: [key] }),
});
