// @typecheck strict
/**
 * Direct Chat — the conversation meta a turn starts from: the compaction
 * summary and its watermark, and the OpenAI response chaining id. Also applies
 * the org's "no web search after an upload" policy to files already in the
 * conversation. (The chat-local step pipeline of the retired Flow tier was set
 * up here too; a turn does not start or load one.)
 */

const agentStore = require('../../../stores/agentStore');
const { encryptionOpts } = require('./shared');
const log = require('../../../telemetry/log');
const { fallback } = require('../../../utils/bestEffort');

/** @typedef {Extract<Awaited<ReturnType<typeof import('./turnSetup').resolveTurnSetup>>, { tiers: unknown }>} TurnSetup */
/** @typedef {Extract<Awaited<ReturnType<typeof import('./toolStackAssembly').assembleToolStack>>, { toolDisclosure: unknown }>} ToolStack */
/** @typedef {Awaited<ReturnType<typeof import('./promptAssembly').buildPromptAndHistory>>} PromptAndHistory */

/**
 * @param {{ req: import('express').Request, userId: string, convId: string, config: TurnSetup['config'], clientHistoryProvided: PromptAndHistory['clientHistoryProvided'], modelId: string, disableSearchOnUpload: boolean, directChatTools: ToolStack['directChatTools'], loadConversation?: import('../../../usecases/ai/directChat/conversationLoad.mts').ConversationLoader | null }} p
 */
async function setupSessionSkills({ req, userId, convId, config, clientHistoryProvided, modelId, disableSearchOnUpload, directChatTools, loadConversation = null }) {
        let lastResponseId = null; // OpenAI Responses API chaining
        let conversationSummary = null; // Compaction summary
        let conversationSummaryUpTo = 0; // Watermark: non-system messages already folded into the summary
        let _loadedSummary = null; // Summary as loaded from meta — persist-time change detection

        // Load metadata from existing conversation
        if (convId) {
            try {
                // The turn's one read (usecases/ai/directChat/conversationLoad.mts): meta and
                // the message count are all this needs, so its unrestored copy serves.
                const existingConv = /** @type {Awaited<ReturnType<typeof agentStore.getDirectConversation>>} */ (await (loadConversation?.(convId)
                    ?? agentStore.getDirectConversation(convId, userId, encryptionOpts(req))));
                if (existingConv) {
                    // Load compaction summary + watermark (summaryUpTo rides
                    // along via the meta spread in getDirectConversation).
                    if (existingConv.conversationSummary) {
                        conversationSummary = existingConv.conversationSummary;
                        _loadedSummary = conversationSummary;
                        if (Number.isInteger(existingConv.summaryUpTo) && existingConv.summaryUpTo > 0) {
                            conversationSummaryUpTo = existingConv.summaryUpTo;
                        }
                    }
                    // Load OpenAI response chaining ID (model-specific).
                    // Never chain when the client supplied history (edit/
                    // retry): the provider-side chain state is the PRE-edit
                    // conversation and would silently ignore the truncation.
                    if (config.providerType === 'openai' && existingConv.lastResponseId) {
                        if (clientHistoryProvided) {
                            log.info('[DirectChat] Client history supplied — invalidating lastResponseId');
                        } else if (existingConv.lastResponseModel === modelId) {
                            lastResponseId = existingConv.lastResponseId;
                            log.info('[DirectChat] Loaded lastResponseId:', lastResponseId);
                        } else {
                            log.info('[DirectChat] Model changed, invalidating lastResponseId');
                        }
                    }
                    // Check DB messages for past file uploads (disableSearchOnUpload policy)
                    if (disableSearchOnUpload && existingConv.messages?.some((/** @type {{ attachments?: unknown[] }} */ m) => m.attachments && m.attachments.length > 0)) {
                        directChatTools = directChatTools.filter(t => !['agent_search', 'read_url'].includes(/** @type {{ name: string }} */ (t.function).name)); // every chat tool is a function tool
                        log.info('[DirectChat] Web search disabled — files found in conversation history DB (org policy)');
                    }
                }
            } catch (e) { fallback('routes/ai/directChat/sessionSkillSetup:setupSessionSkills', e); /* ignore */ }
        }
        return { lastResponseId, conversationSummary, conversationSummaryUpTo, _loadedSummary, directChatTools };
}

module.exports = { setupSessionSkills };
