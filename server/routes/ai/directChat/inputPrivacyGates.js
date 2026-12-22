// @typecheck strict
/**
 * Direct Chat input gates, part two: the PII detection gate (block or
 * tokenize, fail-closed when protection is unavailable) and the interactive
 * pre-flight DLP scanner. Split out of inputGates.js; behaviour unchanged.
 *
 * Each gate returns `{ blocked: true }` after it ended the SSE stream, or the
 * privacy state it produced for the turn.
 */

/** @typedef {import('../../../core/agentRuntime/inputPiiGate').PiiTokenisationInfo} PiiTokenisationInfo */
/** @typedef {import('../../../core/agentRuntime/inputPiiGate').PiiResult} PiiResult */
/**
 * What both gates read from the turn (built in inputGates.js).
 * @typedef {{ req: import('express').Request, res: import('express').Response, send: (event: string, data: unknown) => void,
 *   userId: string, convId?: string | null, messages: import('../../../core/agentRuntime/chatStream/turnState').ChatMessage[],
 *   modelId?: string | null, config: { providerType?: string | null, url?: string, providerName?: string },
 *   hasAttachments?: boolean, chatSignal?: Parameters<typeof import('./chatSignalsTurn').countDirectTurn>[0]['chatSignal'] | null,
 *   appendVolatile: (text: string) => void, userOrgId?: string | null,
 *   orgShield: import('../../../core/agentRuntime/inputPiiGate').Shield, shieldSource: string }} GateCtx
 */
/**
 * @typedef {{ blocked?: boolean, piiTokenMap?: Record<string, string>, tokenizedMessage?: string,
 *   userPrivacyMeta?: { piiTokenizedCount: number, piiCategories: string[] } | { dlpRedactedCount: number, dlpCategories: string[] },
 *   assistantInfo?: PiiTokenisationInfo }} GateOut  userPrivacyMeta: the PII gate's counts, or the DLP preflight's
 */
const { inputPolicy, shieldForDetection } = require('../../../core/privacy/piiDetection/inputPolicy.mts');
const configStore = require('../../../stores/configStore');
const { hasInputProtection, readInputSettings } = require('../../../core/privacy/piiDetection/inputProtection');
const { needsPriorTokens } = require('../../../core/privacy/maskedTokens.mts');
const guardrailEventStore = require('../../../stores/guardrailEventStore');
const { buildTokenPreservationAddendum } = require('../../../core/dlp/tokenPreservationPrompt');
const { startPrivacyScanPhase, messageText } = require('../../../core/agentRuntime/phaseEvents');
const orgHealth = require('../../../services/orgHealth');
const log = require('../../../telemetry/log');
const { fallback, bestEffort } = require('../../../utils/bestEffort');

/**
 * @param {GateCtx} g
 * @param {string} violation_type
 * @param {string} violation_categories
 * @param {string} action_taken
 */
const auditInput = (g, violation_type, violation_categories, action_taken) => guardrailEventStore.logGuardrailEvent({
    organization_id: g.userOrgId || null,
    user_id: g.userId,
    conversation_id: g.convId || null,
    violation_type,
    violation_categories,
    direction: 'input',
    action_taken,
    source: 'direct',
    model: g.modelId || null,
}).catch((e) => fallback('routes/ai/directChat/inputPrivacyGates:auditInput', e));

/**
 * Hydrate the conversation-scoped PII token map from the DB before ANY
 * downstream code reads it. On turn 2+ the streaming un-tokeniser, the token
 * preservation addendum and the inbound-history retokeniser all consult the
 * in-process map, which is {} until hydrated; without this a `[medication_1]`
 * minted on turn 1 survives as literal text in every later reply. Idempotent.
 * @param {string | null | undefined} convId  none in an incognito chat: nothing to hydrate
 */
async function hydrateTokenMap(convId) {
    if (!convId) return null;
    try { return await require('../../../core/dlp/dlpRunner').getConversationTokenMapAsync(convId); }
    catch (err) { bestEffort('routes/ai/directChat/inputPrivacyGates:hydrateTokenMap', err); return null; }
}

/**
 * Tokenize mode found PII: swap in the tokenised text and record what happened.
 * @param {GateCtx} g
 * @param {PiiResult} piiResult
 * @returns {GateOut}
 */
function applyPiiTokens(g, piiResult) {
    const { messages, convId, modelId, orgShield, send, appendVolatile } = g;
    const lastMsg = messages[messages.length - 1];
    if (typeof lastMsg.content === 'string') {
        lastMsg.content = piiResult.tokenizedText;
    } else if (Array.isArray(lastMsg.content)) {
        const textPart = lastMsg.content.find((p) => p.type === 'text');
        if (textPart) textPart.text = piiResult.tokenizedText;
    }
    // Register on the shared DLP conversation-token store so the streaming
    // un-tokeniser restores these values on the way back even when DLP itself
    // is disabled.
    try { require('../../../core/dlp/dlpRunner').mergeTokenMap(convId, piiResult.tokenMap); } catch (err) { bestEffort('routes/ai/directChat/inputPrivacyGates:applyPiiTokens', err); /* non-fatal */ }
    // Token names only, never the values they stand for.

    // Tell the AI about the tokenization so it can reference them properly.
    // Shared helper (also used by the agent path); reads conversation-scoped
    // tokens so a value redacted in turn 1 is still recognised in turn 5; a
    // turn without a conversation (incognito) has only this turn's tokens.
    try {
        const scopeMap = require('../../../core/dlp/dlpRunner').getTurnTokenMap(convId, piiResult.tokenMap);
        appendVolatile(buildTokenPreservationAddendum(scopeMap));
    } catch (_) {
        appendVolatile(buildTokenPreservationAddendum(piiResult.tokenMap));
    }

    send('pii_tokenized', {
        entities: piiResult.entities.map(/** @param {{ label?: string, category?: string }} e */ e => ({ label: e.label, category: e.category })),
        tokenCount: Object.keys(piiResult.tokenMap).length,
    });

    // Persistence: the user message gets a redacted badge and the assistant
    // message the privacy panel after a refresh.
    const piiCats = [...new Set(piiResult.entities.map(/** @param {{ label?: string, category?: string }} e */ e => e.label || e.category).filter(Boolean))];
    const piiCount = Object.keys(piiResult.tokenMap).length;
    log.info(`[DirectChat] PII tokenized (${piiCount} tokens)`);
    const userPrivacyMeta = { piiTokenizedCount: piiCount, piiCategories: piiCats };
    /** @type {PiiTokenisationInfo} */
    const assistantInfo = {
        source: 'pii',
        action: 'redact',
        count: piiCount,
        categories: piiCats,
        provider: modelId || null,
        automatic: true,
    };

    // Transparency: when enabled per-org, surface the exact tokenised outbound
    // string so the user can verify what the LLM received.
    if (orgShield?.showRawPayload) {
        send('privacy_payload', {
            tokenizedPrompt: piiResult.tokenizedText,
            provider: modelId || null,
            source: 'pii',
            timestamp: Date.now(),
        });
        assistantInfo.tokenizedPrompt = piiResult.tokenizedText;
        if (piiResult.tokenMap && Object.keys(piiResult.tokenMap).length > 0) {
            send('privacy_token_map', { tokenMap: piiResult.tokenMap, source: 'pii' });
            assistantInfo.tokenMap = piiResult.tokenMap;
        }
    }

    // Log PII tokenize event (fire-and-forget)
    auditInput(g, 'pii', piiResult.entities.map(/** @param {{ label?: string, category?: string }} e */ e => e.label || e.category).join(', '), 'tokenized');
    return { piiTokenMap: piiResult.tokenMap, tokenizedMessage: piiResult.tokenizedText, userPrivacyMeta, assistantInfo };
}

/**
 * Run validateInputForPii under a "Protecting your data…" phase.
 * @param {GateCtx} g
 * @param {ReturnType<typeof hydrateTokenMap>} existingTokenMap
 * @param {Awaited<ReturnType<typeof readInputSettings>>} aiConfig
 */
async function detectPii(g, existingTokenMap, aiConfig) {
    const { messages, userId, send, chatSignal } = g;
    const orgShield = shieldForDetection(g.orgShield);
    const { validateInputForPii } = require('../../../core/privacy/piiDetection');
    // The org Privacy Shield's master `enabled` flag is the only switch
    // needed: detectPii() calls the PII Guard service.
    const orgPiiEnabled = !!orgShield?.enabled;
    const ps = startPrivacyScanPhase(send, messageText(messages[messages.length - 1]), { orgId: g.userOrgId });
    try {
        return await validateInputForPii(messages.slice(-3), orgPiiEnabled, orgShield, null, existingTokenMap, {
            aiConfig, vaultUserId: userId, onProgress: ps.onProgress, report: chatSignal?.pii,
        });
    } finally {
        ps.end();
    }
}

/**
 * A PII gate error: block (fail-closed or block mode, stream ended) or fail-open.
 * @param {GateCtx} g
 * @param {Error & { piiEntities?: Array<{ label?: string, category?: string }>, privacyUnavailable?: boolean, degradedReason?: string, privacyUnavailableKind?: string }} piiError
 * @returns {GateOut}
 */
function handlePiiError(g, piiError) {
    const { send, res } = g;
    if (piiError.privacyUnavailable) {
        // Detection couldn't fully run and the org policy is fail_closed:
        // block rather than send unmasked text to the LLM.
        log.warn(`[DirectChat] 🛑 Privacy protection unavailable (${piiError.degradedReason || 'degraded'}) — blocking (fail_closed)`);
        // `kind` tells a transient failure ("try again") from an oversized
        // message ("split it up"): only one of them is worth retrying.
        send('dlp_blocked', {
            reason: 'pii_unavailable',
            kind: piiError.privacyUnavailableKind || 'unavailable',
            message: piiError.message,
        });
        auditInput(g, 'pii_unavailable', 'privacy_protection_unavailable', 'blocked');
        send('done', {});
        res.end();
        return { blocked: true };
    }
    if (piiError.piiEntities) {
        // Block mode: reject the message
        const categoryList = [...new Set(piiError.piiEntities.map(e => e.label))].join(', ');
        // Categories and a count: the entity texts are the blocked PII.
        log.warn(`[DirectChat] 🚫 PII blocked | categories: ${categoryList} | ${piiError.piiEntities.length} entities`);
        send('guardrail_violation', {
            rules: [categoryList],
            type: 'pii',
            piiEntities: piiError.piiEntities,
            autoDeleteSeconds: 5,
        });
        auditInput(g, 'pii', categoryList, 'blocked');
        send('done', {});
        res.end();
        return { blocked: true };
    }
    // PII service unavailable: fail-open, log and continue
    return {};
}

/**
 * @param {GateCtx} g
 * @param {Parameters<typeof handlePiiError>[1] | null} error
 * @param {string} failureMode
 * @returns {GateOut}
 */
function handleScanFailure(g, error, failureMode) {
    const { chatSignal } = g;
    if (error?.privacyUnavailable || error?.piiEntities) return handlePiiError(g, error);
    // A failure before validation (or while applying tokens) is a
    // protection failure too. Never echo a detector's raw error.
    const open = failureMode === 'fail_open';
    if (chatSignal) chatSignal.pii.status = open ? 'failed_open' : 'failed_closed';
    if (open) {
        log.warn('[DirectChat] Privacy scan failed, allowing under fail_open');
        auditInput(g, 'pii_unavailable', 'privacy_protection_unavailable', 'scan_failed');
        return {};
    }
    return handlePiiError(g, Object.assign(new Error('Privacy protection is temporarily unavailable.'), {
        privacyUnavailable: true, privacyUnavailableKind: 'unavailable',
    }));
}

/**
 * PII detection, independent of content moderation. Action 'block' rejects
 * the message; 'tokenize' replaces PII spans with tokens, passes clean text
 * to the AI and restores tokens in the response. When the org has the
 * interactive DLP gate enabled, this auto-tokenising path is skipped: the
 * DLP pre-flight handles scan + user decision + audit.
 * @param {GateCtx} g
 * @returns {Promise<GateOut>}
 */
async function runPiiGate(g) {
    const { convId, orgShield, chatSignal } = g;
    if (orgShield?.enabled && orgShield.dlpEnabled) return {};
    let failureMode = shieldForDetection(orgShield)?.piiFailureMode || 'fail_closed';
    try {
        // g.config is the selected provider. Only the server's global AI
        // settings can tell us whether a platform-wide gate is on.
        const aiConfig = await readInputSettings(configStore);
        const policy = inputPolicy(aiConfig, false, orgShield, null);
        failureMode = policy.failureMode;
        if (!hasInputProtection(aiConfig, orgShield)) {
            if (chatSignal) chatSignal.pii.status = policy.enabled && policy.action === 'allow' ? 'allowed_by_policy' : 'disabled';
            // Earlier turns may still need restoring after a policy change.
            if (convId && needsPriorTokens(g.messages)) await hydrateTokenMap(convId);
            return {};
        }
        // Detection does not need the previous tokens. Tokenisation waits
        // for the seed, and follow-up tools still get the map on clean turns.
        const seed = hydrateTokenMap(convId);
        const [piiResult] = await Promise.all([detectPii(g, seed, aiConfig), seed]);
        if (piiResult?.tokenizedText) return applyPiiTokens(g, piiResult);
        return {};
    } catch (error) {
        return handleScanFailure(g, error, failureMode);
    }
}

/**
 * The interactive outbound DLP scanner. `orgShield` is already the resolved shape.
 * @param {GateCtx} g
 * @returns {Promise<GateOut>}
 */
async function runDlpGate(g) {
    const { req, send, res, messages, orgShield, userOrgId, convId, userId, modelId, hasAttachments, config, chatSignal } = g;
    const { runDlpPreflight } = require('../../../core/dlp/dlpPreflight');
    // The DLP tokeniser joins this lookup before assigning any counters.
    const seed = hydrateTokenMap(convId);
    const dlp = await runDlpPreflight({
        messages,
        resolvedShield: /** @type {NonNullable<GateCtx['orgShield']>} */ (orgShield), // the gate runs for an enabled shield only
        orgId: userOrgId,
        conversationId: convId,
        userId,
        model: modelId || null,
        // See the equivalent comment in chatStream.js: attachments in this
        // turn already got their own ask-review earlier
        // (processAttachmentsAndUserMessage runs BEFORE this gate in direct
        // chat), so the message-only zero-finding dlpAlwaysReview pause would
        // just be a second, near-empty popup right after that one.
        hasAttachments,
        providerConfig: {
            providerType: config.providerType,
            url: config.url,
            displayName: config.providerName || config.providerType || 'LLM',
        },
        emit: (type, data) => send(type, data),
        audit: {
            organization_id: userOrgId || null,
            user_id: userId,
            model: modelId || null,
            source: 'direct',
        },
    });
    if (chatSignal) chatSignal.dlp = { outcome: dlp.outcome, scanStatus: dlp.scanStatus, categories: Array.isArray(dlp.categories) ? dlp.categories : [], override: dlp.override === true, tooShort: dlp.tooShort === true };
    if (dlp.blocked) {
        // Metadata only: outcome/policy, never the scanned content.
        orgHealth.problem('chat.dlp_blocked', {
            orgId: userOrgId || null, source: 'directChat', req,
            meta: { outcome: dlp.outcome || 'blocked', reason: dlp.outcome || 'blocked' },
        });
        // The route ends the stream cleanly (no thrown error), the same
        // response shape for policy / user / timeout blocks.
        send('done', {}); res.end();
        return { blocked: true };
    }
    await seed;
    return dlpGateOut(dlp, g);
}

/**
 * The privacy state a DLP review that let the turn go on leaves for it.
 * @param {Awaited<ReturnType<typeof import('../../../core/dlp/dlpPreflight').runDlpPreflight>>} dlp
 * @param {Pick<GateCtx, 'convId' | 'appendVolatile'>} g
 * @returns {GateOut}
 */
function dlpGateOut(dlp, { convId, appendVolatile }) {
    /** @type {GateOut} */
    const out = {};
    if (dlp.outcome === 'redacted') {
        out.piiTokenMap = dlp.tokenMap; // reuse the existing un-tokenise path on the response
        // The redacted text of the message, as the model got it: the stored row, the memory extractor and the
        // title model read this too, so a value the person chose to redact stays out of every later model call.
        if (typeof dlp.redactedText === 'string') out.tokenizedMessage = dlp.redactedText;
        // Tell the AI about the tokens so it reuses placeholders verbatim (and
        // never invents `[your name]` for sign-offs).
        const scopeMap = require('../../../core/dlp/dlpRunner').getTurnTokenMap(convId, dlp.tokenMap);
        appendVolatile(buildTokenPreservationAddendum(scopeMap));
    }
    if (dlp.userPrivacyMeta) out.userPrivacyMeta = dlp.userPrivacyMeta;
    if (dlp.assistantTokenisationInfo) out.assistantInfo = dlp.assistantTokenisationInfo;
    return out;
}

module.exports = { runPiiGate, runDlpGate };
