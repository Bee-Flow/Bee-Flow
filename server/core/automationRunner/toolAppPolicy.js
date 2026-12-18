// @typecheck strict
/** Apply an explicit destination rule to the existing automation tool scanner. */
const { appPolicyForTool } = require('../privacy/toolAppPolicies.mts');

/**
 * @param {Awaited<ReturnType<typeof import('./safety').resolveAutomationPolicy>>} policy
 * @param {string} toolName
 * @param {Record<string, unknown>} args
 */
function policyForApp(policy, toolName, args) {
    const shield = policy.shield;
    if (!shield?.enabled) return policy;
    const { classifyToolClass, blockCategoriesForTool } = require('../privacy/orgShield');
    const cls = classifyToolClass(toolName, args);
    const rule = appPolicyForTool(shield.toolPiiPolicy, cls, toolName);
    if (!rule) return policy;

    const categories = blockCategoriesForTool(shield.toolPiiPolicy, cls, toolName);
    return {
        ...policy,
        categories,
        piiEnabled: rule.scanEnabled && categories.length > 0,
        action: 'block',
        monitorIntegrations: policy.monitorIntegrations && rule.scanEnabled,
        scanIdentifiers: true,
    };
}

module.exports = { policyForApp };
