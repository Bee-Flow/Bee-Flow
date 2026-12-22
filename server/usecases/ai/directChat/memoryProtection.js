// @typecheck strict
/**
 * The memory block of a direct-chat turn, made safe to send.
 *
 * 1. The user's own account data (name, e-mail, organisation, role) goes in
 *    front. It is not a memory, so it goes in whatever the memory policy says
 *    and never counts in the "memories used" chip. First in the block: the
 *    tokeniser then folds a later "tom" in a memory onto the token of the
 *    full name.
 * 2. Defence in depth: stored memories can carry real values from earlier
 *    turns that would otherwise bypass this turn's tokeniser. With the Privacy
 *    Shield on they become reversible conversation tokens (labels on the first
 *    turn of a new chat, swapped later by applyMemorySwap); the account values
 *    are replaced without asking the detector (knownEntities).
 */
'use strict';

const log = require('../../../telemetry/log');
const configStore = require('../../../stores/configStore');
const { readInputSettings } = require('../../../core/privacy/piiDetection/inputProtection');
const userStore = require('../../../stores/userStore');
const { loadUserIdentity } = require('../../../core/memory/userIdentityContext');
const { memoryScanPolicy, tokenizeMemoryContext } = require('../../../core/memory/scrubMemoryContext');

/**
 * @param {{ memoryContext: string, userId: string, conversationId?: string | null,
 *   resolveShield: () => Promise<import('../../../core/memory/scrubMemoryContext').MemoryOrgShield | null> }} params
 * @returns {Promise<{ memoryContext: string, memorySwap: { raw: string, labelled: string, orgShield: import('../../../core/memory/scrubMemoryContext').MemoryOrgShield | null, knownEntities: import('../../../core/memory/scrubMemoryContext').KnownEntity[] } | null }>}
 */
async function protectMemoryContext({ memoryContext, userId, conversationId, resolveShield }) {
    let memorySwap = null;
    const identity = await loadUserIdentity(userId, { userStore });
    if (identity.text) memoryContext = '\n\n' + identity.text + memoryContext;
    if (!memoryContext) return { memoryContext, memorySwap };

    try {
        const { shieldForDetection } = require('../../../core/privacy/piiDetection/inputPolicy.mts');
        const shield = shieldForDetection(await resolveShield());
        const orgShield = memoryScanPolicy(shield, shield?.enabled ? null : await readInputSettings(configStore));
        if (!orgShield) return { memoryContext, memorySwap };

        const knownEntities = identity.knownEntities;
        const { text, mode } = await tokenizeMemoryContext(memoryContext, orgShield, { conversationId: conversationId || null, userId, knownEntities });
        if (!conversationId && mode === 'labels') memorySwap = { raw: memoryContext, labelled: text, orgShield, knownEntities };
        memoryContext = text;
    } catch (err) {
        log.warn('[DirectChat] Optional memory omitted because protection was unavailable');
        memoryContext = '';
    }
    return { memoryContext, memorySwap };
}

module.exports = { protectMemoryContext };
