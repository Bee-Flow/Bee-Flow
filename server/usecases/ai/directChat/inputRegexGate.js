// @typecheck strict
/**
 * Direct Chat input gates, part three: the regex guardrails. The org shield's
 * rules merged with the direct-chat-specific collection, checked against the
 * typed message and applied (redact / block) to what the model receives.
 * Split out of inputGates.js; behaviour unchanged.
 */

const configStore = require('../../../stores/configStore');
const { resolveRegexCollections } = require('../../../core/privacy/regexCollections.mts');
const { applyRegexGuardrails, redactRegexText } = require('../../../core/agentRuntime/guardrailsRunner');

/** The direct-chat-specific regex guardrails, from the global rule collections. */
async function directChatRegexConfig() {
    const dcRegexConfig = await configStore.getConfig('direct_chat_regex_guardrails');
    if (!dcRegexConfig?.enabled || !dcRegexConfig.collectionIds?.length) return null;
    const globalConfig = await configStore.getConfig('ai');
    const { rulesWithNames } = resolveRegexCollections(dcRegexConfig.collectionIds, globalConfig?.regexGuardrails);
    const scope = dcRegexConfig.scope || { userInput: true, agentOutput: true };
    const action = dcRegexConfig.action || 'delete';
    return rulesWithNames.length > 0 ? { enabled: true, rulesWithNames, scope, action } : null;
}

/**
 * The merged regex config for the turn: the turn's shield plus the direct-chat guardrails.
 * @param {Parameters<typeof import('../../../core/privacy/orgShield').mergeWithOrgShield>[0]} orgShield
 * @param {string} _shieldSource
 */
async function resolveRegexConfig(orgShield, _shieldSource) {
    // Reuse the shield resolved at the top of the turn (org shield for
    // org-bound users, personal user shield for consumer accounts).
    const { mergeWithOrgShield } = require('../../../core/privacy/orgShield');
    return mergeWithOrgShield(orgShield, await directChatRegexConfig());
}

/**
 * Check user input against the regex rules. Match on the typed message, but
 * redact what the model will actually receive: the PII gate or the DLP
 * pre-flight may already have tokenised the last message, and redacting the
 * raw `message` would write the original values back over those tokens (the
 * agent path does the same with redactBase: processedUserMessage). Keep the
 * separately stored message masked too, without adding attachment text.
 * @param {{ messages: import('../../../core/agentRuntime/chatStream/turnState').ChatMessage[], message: string, tokenizedMessage?: string | null,
 *   regexConfig: Parameters<typeof applyRegexGuardrails>[0]['regexConfig'], audit?: Parameters<typeof applyRegexGuardrails>[0]['audit'], send: Parameters<typeof applyRegexGuardrails>[0]['emit'] }} params
 */
function applyInputRegex({ messages, message, tokenizedMessage, regexConfig, send, audit }) {
    const lastMsg = messages[messages.length - 1];
    const textPart = Array.isArray(lastMsg?.content) ? lastMsg.content.find(p => p.type === 'text') : null;
    const redactBase = typeof lastMsg?.content === 'string' ? lastMsg.content : (textPart ? textPart.text : message);
    const inputRx = applyRegexGuardrails({ text: message, redactBase, regexConfig, scope: 'userInput', emit: send, direction: 'input', audit });
    if (inputRx.action === 'redact') {
        if (typeof lastMsg.content === 'string') {
            lastMsg.content = inputRx.processedText;
        } else if (textPart) {
            textPart.text = inputRx.processedText;
        }
        if (tokenizedMessage) {
            tokenizedMessage = tokenizedMessage === redactBase
                ? inputRx.processedText
                : redactRegexText(tokenizedMessage, regexConfig?.rulesWithNames);
        }
    }
    return { blocked: inputRx.action === 'block', tokenizedMessage };
}

module.exports = { resolveRegexConfig, applyInputRegex };
