// @typecheck strict
const { isShieldUnavailable } = require('../../core/privacy/shieldAvailability');
const { executeSandboxTool } = require('../../core/skills/skillSandbox');

/**
 * Resolve the organisation policy independently before dispatch and before
 * handing the result to the model. A failed result check must not repeat a tool.
 * @param {NonNullable<Parameters<typeof executeSandboxTool>[2]> & {userId: string}} context
 * @param {{agentId: string | null, modelId: string}} attribution
 */
function skillTestTools(context, { agentId, modelId }) {
    const { userId, orgId } = context;
    const toolPiiGate = require('../../core/privacy/toolPiiGate');
    const shieldGate = toolPiiGate.toolLoopGate({
        shield: () => toolPiiGate.resolveToolShield(
            () => require('../../core/privacy/orgShield').resolveShieldFor({ orgId: orgId || null, userId }), 'Skills/test'),
        tag: 'Skills/test',
        audit: (fields) => require('../../stores/guardrailEventStore').logGuardrailEvent({
            organization_id: orgId || null, user_id: userId, agent_id: agentId,
            ...fields, source: 'skill_test', model: modelId, is_dry_run: true,
        }),
    });
    let resultUnavailable = false;
    /** @param {string} name @param {Record<string, unknown>} args */
    return async (name, args) => {
        if (resultUnavailable) return JSON.stringify({ error: 'A tool ran and its result is unavailable. Do not retry the call.' });
        const refusal = await shieldGate.refuse(name, args);
        if (refusal) return JSON.stringify({ error: refusal.modelError });
        // `kbDeclared` so the tool can tell "no knowledge base linked"
        // from "linked, but not yours" instead of stating the first.
        const out = await executeSandboxTool(name, args, context);
        return shieldGate.forModel(out, name).catch(error => {
            if (isShieldUnavailable(error)) resultUnavailable = true;
            throw error;
        });
    };
}

module.exports = { skillTestTools };
