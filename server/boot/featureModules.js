// @typecheck strict
/**
 * The feature side of core/featureModules.js: every feature module core code
 * (or another feature) calls by name, registered as a getter (nothing below
 * loads until first use).
 * Loaded by boot/featureRegistrations.js. The name is the path relative to
 * server/; add a line here when core, or a feature, needs another feature's module,
 * and use featureModule(name) there, never a require.
 */

'use strict';

const { registerFeatureModules } = require('../core/featureModules');

registerFeatureModules({
    // chat turn, tasks, custom integrations, KB
    'integrations/workspaceTools': () => require('../integrations/workspaceTools'),
    'integrations/agentSearchTools': () => require('../integrations/agentSearchTools'),
    // web search for App Studio AI steps (appStudio/aiWebSearch.mts, aiCapabilities.mts)
    'integrations/agentSearchEgress': () => require('../integrations/agentSearchEgress'),
    'integrations/webSearchAvailability': () => require('../integrations/webSearchAvailability'),
    'integrations/customIntegrationRunner': () => require('../integrations/customIntegrationRunner'),
    // every integration's tool arrays, for getIntegrationTools
    'integrations/coreToolsets': () => require('../integrations/coreToolsets'),
    // filling in a template in a project's team chat (projects/chatTemplateFillTools.mts)
    'integrations/templateFillTools': () => require('../integrations/templateFillTools.mts'),
    'integrations/templateFillToolDefs': () => require('../integrations/templateFillToolDefs.mts'),
    // documents, webpages, KB
    'services/browserProvider': () => require('../services/browserProvider'),
    'services/email/draft': () => require('../services/email/draft.mts'),
    'services/presentationRenderer': () => require('../services/presentationRenderer'),
    'services/documentCompose': () => require('../services/documentCompose'),
    'services/webpageSnapshot': () => require('../services/webpageSnapshot'),
    'services/pwtRunner': () => require('../services/pwtRunner'),
    // automation
    'automation/toolRegistry': () => require('../automation/toolRegistry'),
    'automation/agentCallableTools': () => require('../automation/agentCallableTools'),
    'automation/datatableUsageSync': () => require('../automation/datatableUsageSync'),
    'automation/formTriggerContract': () => require('../automation/formTriggerContract'),
    // what projects/ (Blueprints, Solution stages, completeness) needs of
    // automation/ and appStudio/: features may not require each other either
    'automation/goLive': () => require('../automation/goLive'),
    'automation/aiActCheck': () => require('../automation/aiActCheck'),
    'automation/subscriptionSync': () => require('../automation/subscriptionSync'),
    'automation/approvalEvents': () => require('../automation/approvalEvents'),
    'automation/approvalNotify': () => require('../automation/approvalNotify'),
    'automation/portability': () => require('../automation/portability'),
    'automation/datatableUsage': () => require('../automation/datatableUsage'),
    'automation/validate': () => require('../automation/validate'),
    'appStudio/definitionGate': () => require('../appStudio/definitionGate.mts'),
    // the server's own build of every React block an installed app carries
    'appStudio/code/reactBlockBuild': () => require('../appStudio/code/reactBlockBuild.mts'),
    'appStudio/appAssets': () => require('../appStudio/appAssets.mts'),
    'appStudio/portabilityReport': () => require('../appStudio/portabilityReport.mts'),
    'appStudio/automationUsageSync': () => require('../appStudio/automationUsageSync'),
    'appStudio/triggers/deploySync': () => require('../appStudio/triggers/deploySync.mts'),
    // what travels with an app in a Solution besides its definition and data model (the tests)
    'appStudio/appParts': () => require('../appStudio/appParts.mts'),
    // an App Studio table read by a chat agent's datatable_query (core/tools/datatableTools.js)
    'appStudio/tableLookupTarget': () => require('../appStudio/tableLookupTarget.mts'),
    // the derive rules of a table on every record write (appStudio/actionExecutor/records.js and
    // the other write paths): the rules write through those modules, so they look the rules up by name
    'appStudio/derive/deriveSync': () => require('../appStudio/derive/deriveSync.mts'),
    // agents, projects
    'agents/memory/extractor': () => require('../agents/memory/extractor'),
    // a filled-in document filed into a project from the chat (integrations/templateFillTools.mts)
    'projects/documentFiling': () => require('../projects/documentFiling.mts'),
});
