/** @typedef {import('../../../core/agentRuntime/chatStream/turnState').ChatMessage} ChatMessage */
// @typecheck
/**
 * Direct Chat input gates, part one: the Unicode-smuggling defense and the
 * Privacy Shield this turn runs under (org shield, the personal shield of a
 * consumer account, or the sole org shield for a super-admin without an org
 * binding on a single-tenant self-hosted installation).
 */

const guardrailEventStore = require('../../../stores/guardrailEventStore');
const log = require('../../../telemetry/log');
const { bestEffort } = require('../../../utils/bestEffort');

/**
 * Must run FIRST, before moderation, PII and regex guardrails: strips hidden
 * payloads encoded via Variation Selectors / Tags block.
 * @param {(arg0: string, arg1: { strippedCount: number; messageIndices: number[]; }) => void} send
 * @param {ChatMessage[]} messages
 */
function stripUnicodeSmuggling(messages, send) {
    const { sanitizeMessagesUnicode } = require('../../../utils/unicodeSanitizer');
    const unicodeResult = sanitizeMessagesUnicode(messages);
    if (unicodeResult.smugglingDetected) {
        log.warn(`[DirectChat] 🚨 Unicode smuggling stripped: ${unicodeResult.totalStripped} hidden chars`);
        send('unicode_smuggling_detected', {
            strippedCount: unicodeResult.totalStripped,
            messageIndices: unicodeResult.detectedIn,
        });
    }
    return unicodeResult;
}

/**
 * The deferred audit row for stripped smuggling (it needs the org id).
 * @param {{ smugglingDetected: boolean; totalStripped: number; detectedIn: number[]; }} unicodeResult
 */
function logUnicodeSmuggling(unicodeResult, { userOrgId, userId, convId, modelId }) {
    if (!unicodeResult.smugglingDetected) return;
    guardrailEventStore.logGuardrailEvent({
        organization_id: userOrgId || null,
        user_id: userId,
        conversation_id: convId || null,
        violation_type: 'unicode_smuggling',
        violation_categories: `${unicodeResult.totalStripped} hidden chars`,
        direction: 'input',
        action_taken: 'stripped',
        source: 'direct',
        model: modelId || null,
    }).catch((e) => bestEffort('routes/ai/directChat/inputShield:logUnicodeSmuggling', e));
}

/**
 * The caller's org for shield/PII resolution. Super-admins get `null` from
 * resolveUserOrgIds (intentional: it bypasses org-scoped filtering for read
 * queries); here their actual org binding is still wanted, so fall back to
 * session.user.organizationId.
 */
async function resolveTurnOrgId(req) {
    const turn = turnPolicies.get(req);
    if (turn && turn.userId === req.session?.user?.id) return turn.userOrgId;
    const { resolveUserOrgIds } = require('../../../auth');
    const userOrgIds = await resolveUserOrgIds(req);
    return (userOrgIds && userOrgIds.size > 0)
        ? Array.from(userOrgIds)[0]
        : (req.session?.user?.organizationId || null);
}

/**
 * Resolve the organisation or personal policy once per turn. Only an
 * unbound, self-hosted operator on a single-tenant installation can use
 * the legacy fallback when no organisation or personal policy applies.
 */
async function resolveTurnShield(/** @type {import('express').Request} */ req, { userOrgId, userId }) {
    // The attachment, knowledge and text stages may overlap. Only this
    // request and this exact identity can reuse a resolved policy, even null.
    const previous = turnPolicies.get(req);
    if (previous && previous.userId === userId && previous.userOrgId === userOrgId) return previous.pending;
    const pending = resolvePolicy(req, userOrgId, userId);
    turnPolicies.set(req, { userOrgId, userId, pending });
    return pending;
}

const turnPolicies = new WeakMap();

async function resolvePolicy(req, userOrgId, userId) {
    const { resolveShieldFor, resolveOrgShield } = require('../../../core/privacy/orgShield');
    const orgShield = await resolveShieldFor({ orgId: userOrgId, userId });
    if (orgShield?.enabled) return { orgShield, shieldSource: userOrgId ? 'org' : 'user' };
    // Only the unbound operator of a self-hosted installation can use the
    // legacy fallback. One saved policy alone does not prove a single tenant.
    if (!userOrgId && req.session?.isAdmin && require('../../../license').deploymentMode() === 'self-hosted') {
        const orgs = await require('../../../stores/userStore').getAllOrganizations();
        if (orgs.length === 1) {
            const soleShield = await resolveOrgShield(orgs[0].id);
            if (soleShield?.enabled) return { orgShield: soleShield, shieldSource: 'sole-org' };
        }
    }
    return { orgShield: null, shieldSource: 'none' };
}

/**
 * Inject moderation-violation context into the volatile block so the AI can
 * explain, and strip the violating user message: only a placeholder goes to
 * the model.
 * @param {(value: string) => void} appendVolatile
 * @param {ChatMessage[]} messages
 */
function applyModerationViolation(messages, appendVolatile) {
    appendVolatile(`\n\n[IMPORTANT: The user's message was flagged by our content safety policy. You must briefly explain that their message could not be processed because it was flagged by our content policy, and politely ask them to rephrase. Keep your response short (1-2 sentences). Do not reveal the specific violation category. Do not process or answer the original request.]`);
    const lastMsg = messages[messages.length - 1];
    if (lastMsg?.role === 'user') {
        if (typeof lastMsg.content === 'string') {
            lastMsg.content = `[Message flagged by content moderation]`;
        } else if (Array.isArray(lastMsg.content)) {
            // Multimodal message: replace only text parts, keep structure
            lastMsg.content = lastMsg.content.map(part =>
                part.type === 'text' ? { type: 'text', text: '[Message flagged by content moderation]' } : part
            );
        }
    }
}

module.exports = { resolveCurrentTurnShield: resolvePolicy, stripUnicodeSmuggling, logUnicodeSmuggling, resolveTurnOrgId, resolveTurnShield, applyModerationViolation };
