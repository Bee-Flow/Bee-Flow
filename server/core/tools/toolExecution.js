// @typecheck
/**
 * Tool Execution — Component/system tool management and execution
 * 
 * Extracted from agentRuntime.js.
 * Handles converting components to OpenAI tool format and executing component
 * tools, including the `execute_component` system tool.
 */

const componentManager = require('../cms/componentManager');
const executionEngine = require('../executionEngine');
const log = require('../../telemetry/log');

// Convert a component to OpenAI tool format
// fixedParams is an object { paramName: value } - these params are hidden from AI
function componentToTool(component, fixedParams = null) {
    const rawInputs = component.definition?.inputs || {};
    const properties = {};
    /** @type {string[]} */
    const required = [];

    const isJsonSchemaFormat = rawInputs.type === 'object' && rawInputs.properties;
    const inputFields = isJsonSchemaFormat ? rawInputs.properties : rawInputs;
    const schemaRequired = isJsonSchemaFormat ? (rawInputs.required || []) : [];

    const fixedParamNames = fixedParams ? Object.keys(fixedParams) : [];

    for (const [name, config] of Object.entries(inputFields)) {
        if (fixedParamNames.includes(name)) continue;

        const type = typeof config === 'string' ? config : config.type;
        let jsonType = 'string';

        if (type === 'number' || type === 'integer') jsonType = 'number';
        else if (type === 'boolean') jsonType = 'boolean';
        else if (type === 'object' || type === 'json') jsonType = 'object';
        else if (type === 'array') jsonType = 'array';

        properties[name] = {
            type: jsonType,
            description: typeof config === 'object' && config.description
                ? config.description
                : `Input: ${name}`
        };

        if (isJsonSchemaFormat) {
            if (schemaRequired.includes(name)) {
                required.push(name);
            }
        } else if (typeof config !== 'object' || config.default === undefined) {
            required.push(name);
        }
    }

    return {
        type: 'function',
        function: {
            name: component.id.replace(/-/g, '_'),
            description: component.definition?.description || `Execute ${component.definition?.name || component.id}`,
            parameters: {
                type: 'object',
                properties,
                required
            }
        }
    };
}

// System Tools. There is no Component Designer agent (with its component write
// tools) any more; `execute_component` is kept, and no
// agent is given it (see the agentId check in executeComponentTool).
const SYSTEM_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'execute_component',
            description: 'Execute any available component by ID. Use this to test a component after creating it.',
            parameters: {
                type: 'object',
                properties: {
                    componentId: { type: 'string', description: 'The ID of the component to execute' },
                    inputs: {
                        type: 'object',
                        description: 'Input values for the component execution'
                    }
                },
                required: ['componentId']
            }
        }
    },
];

// Execute System Tools
/**
 * @param {string} name
 */
async function executeSystemTool(name, args) {
    log.info(`[AgentRuntime] Executing system tool: ${name}`);

    if (name === 'execute_component') {
        try {
            const result = await executeComponentTool(args.componentId.replace(/-/g, '_'), args.inputs || {});
            return result;
        } catch (e) {
            return { error: /** @type {Error} */ (e).message };
        }
    }

    return { error: `System tool ${name} not found` };
}

/**
 * A subworkflow runs for its owner, or for a caller in the owner's
 * organisation (the scope agent tools offer them in, agentTools.js).
 * @param {{ owner_id?: string | null }} workflow
 * @param {string | null} callerUserId
 */
async function subworkflowRunnableBy(workflow, callerUserId) {
    if (!callerUserId || !workflow?.owner_id) return false;
    if (workflow.owner_id === callerUserId) return true;
    const userStore = require('../../stores/userStore');
    const [caller, owner] = await Promise.all([userStore.getUser(callerUserId), userStore.getUser(workflow.owner_id)]);
    return !!caller?.organizationId && caller.organizationId === owner?.organizationId;
}

/** @param {{ askerUserId?: string, userId?: string, user_id?: string } | null | undefined} userAuth */
const callerOf = (userAuth) => userAuth?.askerUserId || userAuth?.userId || userAuth?.user_id || null;

/**
 * A subworkflow exposed as an agent tool, run for the caller
 * (userAuth.askerUserId, else userAuth.userId) when subworkflowRunnableBy allows it.
 * @param {string} workflowId
 */
async function runSubworkflowTool(workflowId, args, userAuth, fixedParams) {
    const workflowStore = require('../../stores/workflowStore');
    try {
        const workflow = await workflowStore.getWorkflowById(workflowId);
        if (!workflow || !(await subworkflowRunnableBy(workflow, callerOf(userAuth)))) {
            return { error: `Subworkflow '${workflowId}' not found` };
        }

        const finalArgs = { ...(args || {}), ...(fixedParams || {}) };
        const workflowCopy = JSON.parse(JSON.stringify(workflow));
        const triggerNode = workflowCopy.nodes.find(n =>
            n.type === 'trigger-subworkflow' ||
            n.data?.componentId === 'trigger-subworkflow'
        );

        if (triggerNode) {
            triggerNode.data = triggerNode.data || {};
            triggerNode.data.inputValues = {
                ...(triggerNode.data.inputValues || {}),
                inputData: finalArgs.inputData || finalArgs,
                _triggerType: 'agent',
                _callerId: 'ai-agent'
            };
        }

        const result = await executionEngine.executeWorkflow(workflowCopy, userAuth);
        return { success: true, result };
    } catch (error) {
        return { error: /** @type {Error} */ (error).message };
    }
}

// Execute a component as a tool
// fixedParams are merged on top of AI-chosen args (fixed params override)
/**
 * @param {string} toolName
 * @param {{ agentId?: string | null, a2ui?: import('../conversation/a2uiTool.mts').A2uiTurn | null }} [caller] the agent
 *   calling, and the chat's surfaces (an MCP result with A2UI is shown through them)
 */
async function executeComponentTool(toolName, args, userAuth = {}, fixedParams = null, caller = {}) {
    const { agentId = null, a2ui = null } = caller;
    // Check for System Tools first
    if (SYSTEM_TOOLS.some(t => t.function.name === toolName)) {
        // The only agent ever allowed these was the removed Component Designer.
        if (agentId) {
            return { error: `Access Denied: Agent '${agentId}' is not authorized to use system tool '${toolName}'.` };
        }
        return executeSystemTool(toolName, args);
    }

    // Check for MCP tools (prefixed with "mcp_")
    if (toolName.startsWith('mcp_')) {
        try {
            const mcpManager = require('../mcpManager');
            const userId = userAuth?.userId || userAuth?.user_id || null;
            /** @type {import('../conversation/a2uiTool.mts').A2uiShown | null} */
            let shown = null;
            const result = await mcpManager.callToolByPrefixedName(toolName, args || {}, userId, {
                a2ui,
                // A2UI in the result and an MCP Apps View can both come along: one answer shows both, in order.
                onA2ui: (/** @type {import('../conversation/a2uiTool.mts').A2uiShown} */ s) => {
                    shown = shown ? {
                        messages: [...shown.messages, ...s.messages],
                        surfaceIds: [...shown.surfaceIds, ...s.surfaceIds],
                        retired: [...(shown.retired ?? []), ...(s.retired ?? [])],
                    } : s;
                },
            });
            const text = typeof result === 'string' ? result : JSON.stringify(result);
            // An interface the MCP server sent along: shown like show_ui's (core/conversation/a2uiTool.mts); its text still reaches the model.
            if (!shown) return { result: text };
            const { messages, surfaceIds, retired } = /** @type {import('../conversation/a2uiTool.mts').A2uiShown} */ (shown);
            return { result: text, _action: 'a2ui', _messages: messages, surfaceIds, ...(retired?.length ? { retired } : {}) };
        } catch (err) {
            log.error(`[MCP] Tool call failed for ${toolName}:`, /** @type {Error} */ (err).message);
            return { error: `MCP tool error: ${/** @type {Error} */ (err).message}` };
        }
    }

    const componentId = toolName.replace(/_/g, '-');

    // Check if this is a subworkflow (virtual component)
    if (componentId.startsWith('subworkflow-')) return runSubworkflowTool(componentId.replace('subworkflow-', ''), args, userAuth, fixedParams);

    const components = componentManager.getComponents();
    const component = components.find(c => c.id === componentId);

    if (!component) {
        // Common hallucination when no web-search tool is registered: the
        // model invents a `search` / `web_search` / `google_search` call.
        // Convert that into actionable feedback instead of leaking the
        // internal "Component" abstraction.
        const SEARCH_HALLUCINATIONS = new Set(['search', 'web-search', 'google-search', 'bing-search', 'serper-search']);
        if (SEARCH_HALLUCINATIONS.has(componentId)) {
            return { error: `No web-search tool is currently available. An admin needs to configure Agent Search (Admin → AI configuration → Search & retrieval) — either set SEARCH_SERVICE_URL, or set search_provider=node-search with a serper_api_key.` };
        }
        return { error: `Unknown tool '${toolName}'. The agent attempted to call a tool that is not registered for this session.` };
    }

    // Start with default values from component definition
    const defaultArgs = {};
    const inputDefs = component.definition?.inputs || {};
    for (const [name, config] of Object.entries(inputDefs)) {
        if (typeof config === 'object' && config.default !== undefined) {
            defaultArgs[name] = config.default;
        }
    }

    // Merge: defaults -> AI args -> fixed params (later overrides earlier)
    const finalArgs = { ...defaultArgs, ...(args || {}), ...(fixedParams || {}) };

    const workflow = {
        nodes: [{
            id: 'tool-node',
            type: componentId,
            data: { inputs: finalArgs }
        }],
        edges: []
    };

    try {
        const result = await executionEngine.executeWorkflow(workflow, userAuth);
        return result['tool-node'] || { success: true };
    } catch (error) {
        return { error: /** @type {Error} */ (error).message };
    }
}

module.exports = {
    componentToTool,
    executeComponentTool,
    executeSystemTool,
    SYSTEM_TOOLS
};

/**
 * One input of a component.json: a bare type string or a field config.
 * @typedef {string | { type?: string, description?: string, default?: unknown }} ComponentInput
 */

/**
 * A component.json as loaded by componentManager (parsed JSON). `inputs` is a
 * map of name → input, or a JSON-schema object with `properties`/`required`.
 * @typedef {{ name?: string, description?: string, inputs?: Record<string, ComponentInput> }} ComponentDefinition
 */

/**
 * The JSON-schema form of `inputs` (`{ type: 'object', properties, required }`).
 * @typedef {{ type?: string, properties?: Record<string, ComponentInput>, required?: string[] }} ComponentSchemaInputs
 */
