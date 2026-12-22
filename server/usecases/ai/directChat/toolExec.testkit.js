// @typecheck
/** A fresh direct-chat session for each tool dispatch test. */
function toolContext(getTierToolParams, overrides = {}) {
    const events = [];
    const state = {
        activated: [],
        completed: [],
        rounds: 3,
        model: 'model-1',
        planProposed: false,
        images: [],
        swapCalls: 0,
        completeCalls: [],
    };
    const ctx = {
        streamed: false,
        userAuth: { token: 'ua' },
        convId: 'conv-1',
        resolvedTier: 'fast',
        userOrgId: 'org-1',
        userId: 'user-1',
        n8nOrgId: 'org-n8n',
        req: { session: { user: { id: 'user-1' } } },
        regexConfig: null,
        webSearchGuardPiiCategories: null,
        webSearchGuardEnabled: false,
        imageGenSettings: { ig: 1 },
        nanoBananaSettings: { nb: 1 },
        attachments: [],
        sessionSkills: [{ id: 's1' }],
        timezone: 'Europe/Amsterdam',
        webpageBuilderReadSlots: {},
        collectedToolHistory: [],
        getModelId: () => state.model,
        getActivatedSessionSkillIds: () => state.activated,
        setActivatedSessionSkillIds: (ids) => { state.activated = ids; },
        getCompletedSessionSkillIds: () => state.completed,
        getRoundsInCurrentStep: () => state.rounds,
        setRoundsInCurrentStep: (n) => { state.rounds = n; },
        markWebpagePlanProposed: () => { state.planProposed = true; },
        onImageGenerated: (d) => state.images.push(d),
        send: (type, data) => events.push([type, data]),
        applyLoadTools: (args) => ({ loaded: args }),
        swapModelForActiveStage: async () => { state.swapCalls++; },
        handleSessionSkillCompleteResult: (args, res) => state.completeCalls.push([args, res]),
        getTierToolParams,
        ...overrides,
    };
    return { ctx, events, state };
}

function mkToolCall(name, args = {}, id = 'tc-1') {
    return { id, function: { name, arguments: JSON.stringify(args) } };
}

module.exports = { toolContext, mkToolCall };
