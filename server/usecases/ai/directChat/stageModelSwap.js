// @typecheck
/**
 * Direct Chat — the per-stage model swap of a chat-local step pipeline (the
 * retired Flow tier's; a turn does not load one, see turnState.js).
 *
 * When the planner declared a `tier` for a stage, this swaps the turn's
 * modelId/config/adapter/apiKey/apiUrl to that tier for the duration of that
 * stage's LLM rounds; a stage without a tier inherits whatever is loaded.
 * Called after each `activate_session_skill`, and once before the first round,
 * so a step-1 stage already runs on its requested model. Moved verbatim out of
 * streamTurn.js; the handler's `let` bindings are now the TurnState's fields.
 *
 * A swap sends the whole conversation to a model whose prompt cache is cold.
 * Up is worth it (the stage needs the heavier model); down is not once the
 * prefix is large: the cold write on the cheaper model costs more than a read
 * on the warm one. So a lighter stage stays on the loaded model when the last
 * round's prompt was over AUTO_TIER_STAGE_SWAP_MIN_PREFIX tokens (0 = always
 * swap, as before).
 */

const { describeStepMachineState } = require('../../../core/tools/sessionSkillRuntime');
const { resolveModelForTier } = require('../../../core/llm/modelResolver');
const { getProviderForModel } = require('../../../core/aiAgent');
const { getAdapter } = require('../../../core/providers');
const { GreenptUnavailableError, isGreenptSelection } = require('../../../core/providers/greenptModels.mts');
const log = require('../../../telemetry/log');
const { envInt } = require('../../../utils/envNumber.mts');
const { isDowngrade, promptPrefixTokens } = require('../../../core/llm/tierStickiness.mts');

const STAGE_SWAP_MIN_PREFIX = envInt('AUTO_TIER_STAGE_SWAP_MIN_PREFIX', 4000, { min: 0 });

/** The lookups a swap makes; a test hands in its own. */
const DEFAULT_DEPS = { describeStepMachineState, resolveModelForTier, getProviderForModel, getAdapter };

/**
 * The provider of a model: its config, adapter, key and base URL. Throws when the model has no provider.
 * @param {string} modelId
 * @param {{ getProviderForModel?: typeof getProviderForModel, getAdapter?: typeof getAdapter }} [deps]
 */
async function resolveModelProvider(modelId, deps = {}) {
    const config = await (deps.getProviderForModel || getProviderForModel)(modelId);
    const apiUrl = (config.url || '').replace(/\/+$/, '');
    const adapter = (deps.getAdapter || getAdapter)(config.providerType, apiUrl);
    return { config, adapter, apiKey: config.apiKey, apiUrl };
}

/**
 * Put a resolved model on the turn: every later round of the turn calls it.
 * @param {Pick<ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>, 'modelId' | 'config' | 'adapter' | 'apiKey' | 'apiUrl'>} turn
 * @param {{ modelId: string } & Awaited<ReturnType<typeof resolveModelProvider>>} model
 */
function loadModelOnTurn(turn, model) {
    turn.modelId = model.modelId;
    turn.config = model.config;
    turn.adapter = model.adapter;
    turn.apiKey = model.apiKey;
    turn.apiUrl = model.apiUrl;
}

/**
 * @param {ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>} turn
 * @param {Partial<typeof DEFAULT_DEPS>} [deps]
 */
async function swapModelForActiveStage(turn, deps = {}) {
    const d = { ...DEFAULT_DEPS, ...deps };
    const { send, userId } = turn;
    if (!Array.isArray(turn.sessionSkills) || turn.sessionSkills.length === 0) return;
    const state = d.describeStepMachineState(turn.sessionSkills, turn.activatedSessionSkillIds, turn.completedSessionSkillIds);
    const stageId = state.currentActiveId;
    if (!stageId || stageId === turn.activeStageModelStageId) return;
    turn.activeStageModelStageId = stageId;
    const stage = turn.sessionSkills.find((/** @type {{ id: string; }} */ s) => s.id === stageId);
    const stageTier = stage?.tier;
    if (!stageTier) return;   // inherit current model
    // Auto: classify based on what this stage actually demands. We
    // already have the planner's plain-language description/instructions
    // — feed that to the same classifier auto uses for the conversation.
    let targetTier = stageTier;
    if (stageTier === 'auto') {
        try {
            const { classifyWithLLM } = require('../../../core/llm/promptClassifier');
            const classifyTiers = Object.fromEntries(
                Object.entries(turn.tiers).filter(([k]) => !k.startsWith('custom:') && k !== 'swarm')
            );
            const seed = [stage.name, stage.description, stage.instructions].filter(Boolean).join('\n\n');
            const result = await classifyWithLLM(seed, classifyTiers, { userOrgId: turn.userOrgForTiers, userId });
            targetTier = result?.tier || turn.resolvedTier;
        } catch (e) {
            targetTier = turn.resolvedTier;
        }
    }
    const loadedTier = turn.activeStageTier || turn.resolvedTier;
    const prefix = promptPrefixTokens(turn.streamUsage);
    const target = turn.tiers?.[targetTier];
    if (!isGreenptSelection(target?.modelId) && STAGE_SWAP_MIN_PREFIX > 0 && isDowngrade(loadedTier, targetTier) && prefix > STAGE_SWAP_MIN_PREFIX) {
        log.info(`[DirectChat] Stage "${stage.name}" asks for ${targetTier}; staying on ${loadedTier}: its cache holds ${prefix} prompt tokens`);
        return;
    }
    /** @type {string | null} */
    let stageModelId;
    try {
        stageModelId = await d.resolveModelForTier(`tier:${targetTier}`, {
            userOrgId: turn.userOrgForTiers, userId, fallbackTier: turn.resolvedTier,
        });
    } catch (e) {
        if (isGreenptSelection(target?.modelId)) throw new GreenptUnavailableError(target.modelId);
        log.warn(`[DirectChat] Stage tier "${stageTier}" resolution failed for "${stage.name}": ${/** @type {Error} */ (e).message}`);
        return;
    }
    if (isGreenptSelection(target?.modelId) && stageModelId !== target.modelId) throw new GreenptUnavailableError(target.modelId);
    if (!stageModelId) return;
    const speed = target?.modelId === stageModelId ? target.serviceTier : undefined;
    if (stageModelId === turn.modelId) {
        if (turn.chatOptions) turn.chatOptions.serviceTier = speed;
        return;
    }
    try {
        const provider = await resolveModelProvider(stageModelId, d);
        loadModelOnTurn(turn, { modelId: stageModelId, ...provider });
        if (turn.chatOptions) turn.chatOptions.serviceTier = speed;
        turn.activeStageTier = targetTier;
        log.info(`[DirectChat] Stage "${stage.name}" → ${stageTier}${stageTier !== targetTier ? `→${targetTier}` : ''} tier (${turn.modelId})`);
        send('stage_model_swapped', { stageId, stageName: stage.name, tier: targetTier, modelId: turn.modelId });
    } catch (e) {
        if (isGreenptSelection(stageModelId)) throw new GreenptUnavailableError(stageModelId);
        log.warn(`[DirectChat] Stage model swap to "${stageModelId}" failed: ${/** @type {Error} */ (e).message}`);
    }
}

module.exports = { swapModelForActiveStage, resolveModelProvider, loadModelOnTurn };
