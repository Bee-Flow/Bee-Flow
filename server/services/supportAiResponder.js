/**
 * Support AI Auto-Responder — runs after a new support thread is created
 * (or after a follow-up from the requester when the thread is still in
 * AI-handled state). Tries to answer from the Bee Flow knowledge base
 * via the configured "Bee Flow Support" agent, otherwise escalates to staff.
 *
 * Production invariants:
 *   • A thread NEVER stays in `ai_responding` after this function settles.
 *     The outer try/finally guarantees a transition to either `awaiting_user`
 *     (AI answered confidently) or `awaiting_agent` (escalated or errored).
 *   • Every upstream call (KB search, chat) is wrapped in a hard timeout so a
 *     hanging service never blocks the caller for more than ~20s.
 *   • Every transition is mirrored to `support_thread_events` for audit.
 *
 * Configuration (configStore):
 *   support_ai_agent_id  — UUID of an agent in agentStore that has the
 *                          "Bee Flow Support" system prompt and tools.
 *   support_ai_kb_ids    — JSON array of KB UUIDs to search.
 *   support_ai_reply_mode — off | draft | auto (default auto) for the company
 *                          inbox, see core/support/companyAiReplyMode.mts. `off`
 *                          means no model call of any kind for those threads.
 */
let supportStore = require('../stores/supportStore');
let configStore = require('../stores/configStore');
let { chatWithAgent } = require('../core/agentRuntime');
let { quickKBSearch } = require('../core/agentRuntime/knowledgeSearch');
const { trackTurn, supportQueryLog } = require('../core/kb/queryLog/hook.mts');
const { buildSupportToolset, makeActionPolicy } = require('../integrations/supportTools');
const log = require('../telemetry/log');
const { fallback, bestEffort } = require('../utils/bestEffort');
const { COMPANY_AI_REPLY_MODE_KEY, normalizeCompanyAiReplyMode, responderModeFor } = require('../core/support/companyAiReplyMode.mts');
const { makeHandoff, AI_OFF_REASON } = require('./supportAiHandoff.mts');

const handoff = makeHandoff(() => supportStore);

/**
 * Swap the stores and the two calls that reach a model provider (the agent
 * turn and the knowledge-base search) for this process; returns a function
 * that puts the real ones back. For tests.
 * @param {{ supportStore?: any, configStore?: any, chatWithAgent?: any, quickKBSearch?: any }} overrides
 */
function init(overrides = {}) {
    const before = { supportStore, configStore, chatWithAgent, quickKBSearch };
    if (overrides.supportStore) supportStore = overrides.supportStore;
    if (overrides.configStore) configStore = overrides.configStore;
    if (overrides.chatWithAgent) chatWithAgent = overrides.chatWithAgent;
    if (overrides.quickKBSearch) quickKBSearch = overrides.quickKBSearch;
    return () => { ({ supportStore, configStore, chatWithAgent, quickKBSearch } = before); };
}
// @typecheck
const ESCALATE_RE = /\[ESCALATE(?::\s*([^\]]+))?\]/i;
const RESOLVED_RE = /\[RESOLVED\]/i;
const DEFAULT_AUTORESOLVE_THRESHOLD = 0.78;

// Upper bounds — any upstream call that exceeds these gets force-aborted and
// the thread escalates. Tuned to be safely below typical reverse-proxy idle
// timeouts (often 60s).
const KB_SEARCH_TIMEOUT_MS = 8000;
const CHAT_AGENT_TIMEOUT_MS = 25000;

function _stripEscalateToken(text) {
    return (text || '').replace(ESCALATE_RE, '').trim();
}

// The email and the thread view sign every AI reply themselves ("— Bee Flow
// Support (AI)"), so a sign-off the model adds as its last line would show twice.
const SIGN_OFFS = new Set(['bee flow support', 'bee flow support (ai)']);

function _stripTrailingSignOff(text) {
    const lines = (text || '').trimEnd().split('\n');
    const last = (lines[lines.length - 1] || '').trim();
    const dashless = last.startsWith('—') || last.startsWith('–') || last.startsWith('-') ? last.slice(1).trim() : null;
    if (dashless === null || !SIGN_OFFS.has(dashless.toLowerCase())) return text;
    return lines.slice(0, -1).join('\n').trim();
}

/** The reply text without the control tokens and without a trailing sign-off. */
function _cleanReply(text) {
    return _stripTrailingSignOff(_stripEscalateToken(text).replace(RESOLVED_RE, '').trim());
}

function _withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    });
    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        timeout,
    ]);
}

async function _resolveConfig() {
    const agentId = await configStore.getConfig('support_ai_agent_id');
    const kbRaw = await configStore.getConfig('support_ai_kb_ids');
    let kbIds = [];
    if (kbRaw) {
        try {
            kbIds = Array.isArray(kbRaw) ? kbRaw : JSON.parse(kbRaw);
        } catch (_) { kbIds = []; }
    }
    return { agentId: agentId || null, kbIds: Array.isArray(kbIds) ? kbIds : [] };
}

const REPLY_MODES = ['draft', 'auto_confident', 'autonomous'];

function _normalizeConfig(/** @type {Support.ResponderConfig} */ c) {
    return {
        agentId: c.agentId || null,
        kbIds: Array.isArray(c.kbIds) ? c.kbIds : [],
        replyMode: REPLY_MODES.includes(c.replyMode) ? c.replyMode : 'draft',
        autoresolveThreshold: Number(c.autoresolveThreshold) || DEFAULT_AUTORESOLVE_THRESHOLD,
        v2Enabled: !!c.v2Enabled,
        toolsEnabled: c.toolsEnabled !== undefined ? !!c.toolsEnabled : !!c.v2Enabled,
        enabledToolIds: Array.isArray(c.enabledToolIds) ? c.enabledToolIds : [],
        // Designated operator: integration tools (Gmail/Calendar/n8n/YouTrack/…)
        // resolve + execute under THIS user's identity and org (never the
        // requester's). null = no integration tools.
        operatorUserId: c.operatorUserId || null,
        operatorOrgId: c.operatorOrgId || null,
        // The organisation that OWNS the inbox — the one whose knowledge the
        // responder may quote to a customer. Not the requester's org: a
        // logged-in customer from another tenant must not widen this.
        orgId: c.orgId || null,
    };
}

/**
 * Resolve the effective per-run config. A caller that owns a thread tied to a
 * tenant inbox injects `config` (or a `resolveConfig` async fn). When neither
 * is given we fall back to the GLOBAL configStore keys — Bee Flow's own company
 * inbox, `replyMode: 'legacy'`, behaviour unchanged.
 * @param {Support.ResponderOptions} [opts]
 */
async function _resolveEffectiveConfig(thread, opts = {}) {
    if (opts.config) return _normalizeConfig(opts.config);
    if (typeof opts.resolveConfig === 'function') {
        const c = await opts.resolveConfig(thread);
        if (c) return _normalizeConfig(c);
    }
    // The company inbox's own switch: `off` stops here, before anything else
    // about the AI is even read.
    const replyMode = responderModeFor(normalizeCompanyAiReplyMode(await configStore.getConfig(COMPANY_AI_REPLY_MODE_KEY)));
    if (replyMode === 'off') return { agentId: null, kbIds: [], replyMode, companyInbox: true };
    const { agentId, kbIds } = await _resolveConfig();
    const threshold = Number(await configStore.getConfig('support_ai_autoresolve_threshold')) || DEFAULT_AUTORESOLVE_THRESHOLD;
    const v2Enabled = !!(await configStore.getConfig('support_ai_v2_enabled'));
    return { agentId, kbIds, replyMode, autoresolveThreshold: threshold, v2Enabled, toolsEnabled: v2Enabled, companyInbox: true };
}

/**
 * Resolve the integration tools the support AI may use this run, scoped to the
 * inbox's designated operator. Returns { tools, session } — `tools` is the
 * intersection of (a) the `integration:<id>` grants on the inbox and (b) what
 * the operator is actually entitled to + has connected (resolved by
 * getIntegrationTools, the same gate used for normal user chat). `session` is a
 * refreshing auth shim for the operator (or a bare {userId} shim if they have no
 * OAuth creds, so non-OAuth tools still work). Fail-closed: returns no tools on
 * any gap or error.
 */
async function _resolveOperatorIntegrations(cfg) {
    const empty = { tools: [], session: null };
    const grantedIntegrationIds = (cfg.enabledToolIds || [])
        .filter(t => typeof t === 'string' && t.startsWith('integration:'))
        .map(t => t.slice('integration:'.length))
        .filter(Boolean);
    if (!grantedIntegrationIds.length || !cfg.operatorUserId) return empty;

    try {
        const automationAuth = require('../auth/automationAuth');
        const { getIntegrationTools } = require('../core/integrations/integrationTools');
        const { toolNamesForApps } = require('../core/featureModules').featureModule('automation/toolRegistry');

        // Refreshing session from the operator's credential vault. null = the
        // operator has no working OAuth creds for the granted providers; fall
        // back to a bare shim so non-OAuth tools (n8n/YouTrack/Gamma) still load
        // while OAuth tools naturally drop (getIntegrationTools needs accessToken).
        const session = await automationAuth.buildUserAuth(cfg.operatorUserId, { enabledIntegrations: grantedIntegrationIds })
            || { userId: cfg.operatorUserId, accessToken: null, oauthProvider: null, automationProviders: {} };

        const { tools: opTools } = await getIntegrationTools({
            userId: cfg.operatorUserId, session, isAdmin: false,
        });
        // Intersect by exact tool name with the explicitly-granted integrations
        // (getIntegrationTools already enforced org-enabled + entitlement +
        // per-user connection, so a forged/stale grant resolves to nothing).
        const grantedNames = toolNamesForApps(grantedIntegrationIds);
        const tools = (opTools || []).filter(t => grantedNames.has(t.function?.name));
        if (!tools.length) return { tools: [], session: null };
        log.info(`[SupportAI] operator ${cfg.operatorUserId} contributed ${tools.length} integration tool(s) from grants [${grantedIntegrationIds.join(', ')}]`);
        return { tools, session };
    } catch (e) {
        log.warn('[SupportAI] operator integration tools unavailable:', e.message);
        return empty;
    }
}

/**
 * The knowledge bases this run may actually quote from.
 *
 * ── WHY THE GRANT ALONE IS NOT ENOUGH ───────────────────────────────
 * `cfg.kbIds` is an explicit grant: an admin picked these bases for this
 * inbox, and a base nobody granted is never searched. But the grant is a
 * snapshot. A base that was org-wide when it was picked and has since been
 * unpublished, narrowed to one group, or moved to somebody's personal space
 * would keep answering — and here the answer is emailed to a customer, often
 * outside the organisation entirely. There is no session to re-check against:
 * `aiUserId` is synthetic (`support-ai:<inbox>:<thread>`), so there is no
 * person whose reach could be consulted.
 *
 * So this is the embed rule, and for the same reason: what may face the
 * public is what the organisation PUBLISHED to itself, plus system reference
 * text. A draft is unfinished and a group-restricted base was restricted on
 * purpose; neither was ever meant to be quoted to a customer, grant or no
 * grant.
 *
 * Fails to NOTHING, never to the raw list: an unresolvable org means the
 * responder answers from the thread alone (and escalates, which is the
 * designed outcome when it cannot answer), rather than from bases it could
 * not verify.
 */
async function _grantedKbIds(cfg) {
    const granted = Array.isArray(cfg.kbIds) ? cfg.kbIds.filter(id => typeof id === 'string' && id) : [];
    if (!granted.length) return [];
    try {
        const { filterKbIdsForPublicAnswer } = require('../core/kb/kbVisibility');
        return await filterKbIdsForPublicAnswer(granted, {
            orgIds: cfg.orgId ? new Set([cfg.orgId]) : new Set(),
            // The legacy global-config path (Bee Flow's own company inbox) is
            // configured from a configStore key, not an inbox row, so it has no
            // organisation to compare a base against. The org test is skipped
            // there and ONLY the org test: a draft, a group-restricted base and
            // a personal one are still refused, which is what actually keeps an
            // unfinished base out of a customer's inbox.
            requireOrgMatch: !!cfg.orgId,
            agentId: cfg.agentId || null,
            context: 'support_reply',
        });
    } catch (e) {
        log.warn('[SupportAI] KB visibility check failed — answering without grounding:', e.message);
        return [];
    }
}

/**
 * Run KB search + the agent loop and parse the candidate reply. Pure of any
 * thread mutation — the caller decides what to do with the result based on the
 * inbox's reply mode. Returns the parsed candidate (or throws on a hard agent
 * error so the caller can escalate).
 */
async function _composeAiReply({ thread, messages, lastRequester, cfg, aiUserId }) {
    let kbHits = [];
    const supportLogs = {}; // KB query log: every search of this reply registers here
    // One visibility-filtered list for the first-pass search AND the
    // support_search_knowledge_base tool, so the tool cannot reach further.
    const kbIds = await _grantedKbIds(cfg);
    try {
        if (kbIds.length) {
            kbHits = await _withTimeout(
                quickKBSearch(aiUserId, kbIds, lastRequester.body, { topK: 4, log: supportQueryLog(thread, cfg, supportLogs) }),
                KB_SEARCH_TIMEOUT_MS,
                'quickKBSearch',
            );
        }
    } catch (e) {
        log.warn('[SupportAI] quickKBSearch failed:', e.message);
    }

    const kbContext = kbHits.length
        ? `\n\n[Reference material — only cite if directly relevant:]\n${kbHits.map((h, i) => `(${i + 1}) ${h.title}\n${h.content}`).join('\n\n')}`
        : '';

    // The organisation's name and the requester's role in it (stored when the
    // ticket was created), so the reply can fit an org admin; never the raw id.
    const orgBits = [
        thread.requester_org_name ? `organisation "${thread.requester_org_name}"` : null,
        thread.requester_org_role ? `role in it: ${thread.requester_org_role}` : null,
    ].filter(Boolean);
    const requesterLine = thread.requester_user_id
        ? `Logged-in user${orgBits.length ? ` (${orgBits.join(', ')})` : ''}.`
        : (thread.source === 'email' ? `Customer reached the team by email.` : `Anonymous requester (came in via marketing form).`);

    const transcript = messages.map(m => {
        const who = m.author_kind === 'requester' ? 'Customer'
            : m.author_kind === 'ai' ? 'AI (previous turn)'
                : m.author_kind === 'staff' ? 'Support staff'
                    : 'System';
        return `${who}: ${m.body}`;
    }).join('\n\n');

    // Resolve the tool set the agent may use this run (read lookups and/or
    // mutating actions, the latter gated by reply mode).
    const { tools: supportToolset, actionLevel } = buildSupportToolset({
        enabledToolIds: cfg.enabledToolIds, toolsEnabled: cfg.toolsEnabled, replyMode: cfg.replyMode,
    });
    const hasReadTools = supportToolset.some(t => t.function?.name === 'support_search_knowledge_base');
    const hasActionTools = actionLevel !== 'none' && supportToolset.some(t => t.function?.name?.startsWith('support_set') || t.function?.name === 'support_assign_to_teammate');

    // Operator-scoped integration tools. The inbox may name a designated
    // operator; the support AI is then allowed the org integrations the admin
    // granted (`integration:<id>` tokens) — but ONLY the ones that operator is
    // actually entitled to and has connected. Resolution + execution both run
    // under the operator's identity (their org = the inbox's org, never the
    // requester's). Fail-closed: any gap leaves integrations off.
    const { tools: integrationTools, session: operatorSession } =
        await _resolveOperatorIntegrations(cfg);

    const toolHint = (supportToolset.length || integrationTools.length)
        ? `You may use the available support tools${hasReadTools ? ' to look up the customer, their organization, subscription, and the knowledge base' : ''}${hasActionTools ? ', and to update this ticket (priority, tags, category, status, assignment, escalation) when clearly warranted' : ''}.${integrationTools.length ? ' You also have connected integration tools (e.g. calendar, files, issue tracking) — use them on the customer\'s behalf only when clearly warranted, and never to email the customer directly (your reply text is sent for you).' : ''} `
        : '';

    const userMessage = `You are answering a customer-support thread.

${requesterLine}
Subject: ${thread.subject}

Full conversation so far:
${transcript}
${kbContext}

Reply only to the customer's most recent message. If the knowledge base does not contain a confident answer, or the question involves account-specific actions you can't safely perform (billing changes, password resets, account deletion, custom-deal pricing, anything escalation-worthy), respond briefly and end your reply with the exact token [ESCALATE: <short reason>]. ${toolHint}If you are confident your reply fully resolves the customer's issue and no human follow-up is needed, append the exact token [RESOLVED] on its own line at the very end. Otherwise answer concisely and cite the KB section by title where applicable.`;

    // A support reply is first-party processing of the customer's OWN email
    // (their address/IBAN/order ids legitimately appear in the thread), sent to
    // the org's already-trusted LLM and returned to the data subject. Bypass the
    // PII hard-block so the responder can actually answer — the org-wide block
    // guard is meant for interactive user→LLM chat, not this flow. (chatWithAgent
    // restores Privacy Shield tokens in its reply and in tool arguments, so a
    // tokenising shield would not put placeholders in the customer's mail; the
    // override is 'allow' because the customer's own data is what the reply is about.)
    // `aiUserId` is synthetic: the KB query log names the requester (null for one without an account), never that id.
    const chatAuth = { userOrgId: thread.organization_id || null, piiActionOverride: 'allow', queryLogCarrier: supportLogs, queryLogAsker: { userId: thread.requester_user_id || null }, supportKbIds: kbIds };
    let actionPolicy = null;
    const extraTools = [...supportToolset, ...integrationTools];
    if (extraTools.length) {
        chatAuth.extraTools = extraTools;
        chatAuth.supportThreadId = thread.id;
        if (actionLevel !== 'none') {
            actionPolicy = makeActionPolicy({ actionLevel });
            chatAuth.supportActionPolicy = actionPolicy;
        }
    }
    // Execute integration tool calls under the operator's identity. This is
    // decoupled from the synthetic `aiUserId` (which chatWithAgent uses to
    // bucket the per-thread conversation), so OAuth tools run off the operator's
    // session, per-user API-key tools off their userId, and n8n off their org.
    if (integrationTools.length && operatorSession && cfg.operatorUserId) {
        chatAuth.session = operatorSession;
        chatAuth.integrationUserId = cfg.operatorUserId;
        chatAuth.integrationOrgId = cfg.operatorOrgId || null;
    }

    const result = await trackTurn(supportLogs, { answerOf: (r) => _cleanReply((r && r.message) || ''), modelOf: (r) => r && r.model }, () => _withTimeout(chatWithAgent(cfg.agentId, aiUserId, userMessage, chatAuth), CHAT_AGENT_TIMEOUT_MS, 'chatWithAgent'));
    const aiResultRaw = (result && result.message) || '';
    const modelUsed = (result && result.model) || null;

    const escalateMatch = aiResultRaw.match(ESCALATE_RE);
    const resolvedMatch = aiResultRaw.match(RESOLVED_RE);
    const cleanBody = _cleanReply(aiResultRaw);
    const tooShort = cleanBody.length < 20;
    const escalated = !!escalateMatch || tooShort || (kbHits.length === 0 && cleanBody.length < 60);
    const escalateReason = escalateMatch?.[1]?.trim()
        || (tooShort ? 'empty_or_too_short' : (kbHits.length === 0 ? 'no_kb_grounding' : null));
    const threshold = cfg.autoresolveThreshold || DEFAULT_AUTORESOLVE_THRESHOLD;
    const topScore = kbHits.length ? (kbHits[0].score || 0) : 0;
    // Autonomous mode trusts the agent's [RESOLVED] verdict and closes the
    // ticket without the KB-confidence gate; other modes still require the top
    // KB hit to clear the threshold before auto-resolving.
    const aiResolved = !escalated && !!resolvedMatch
        && (cfg.replyMode === 'autonomous' || topScore >= threshold);
    const finalBody = cleanBody || 'I was not able to draft a confident response — a human will follow up shortly.';
    const citations = kbHits.map(h => ({ title: h.title, score: h.score, source_uri: h.source_uri }));

    return {
        finalBody, escalated, escalateReason, aiResolved, citations, modelUsed, topScore, kbCount: kbHits.length,
        // True when the agent used an action tool that already moved the ticket's
        // status — the caller must not clobber it with its own transition.
        actionStatusChanged: !!(actionPolicy && actionPolicy.statusChangedByTool),
    };
}

/**
 * Fire-and-forget tag + category suggestion using the fast tier. Never throws.
 */
async function _autoTag(thread, lastBody, draftReply) {
    try {
        const taxonomy = await supportStore.listTags(thread.organization_id || null);
        if (!taxonomy.length) return; // nothing to choose from
        const llmClient = require('../core/llm/llmClient');
        const { resolveAgentModel } = require('../core/agentRuntime');
        const { getAIConfig } = require('../core/aiAgent');
        const modelId = await resolveAgentModel('tier:fast', lastBody, await getAIConfig());
        const result = await llmClient.chat(modelId, [
            { role: 'system', content: 'You assign tags and one category to a support thread. Respond with strict JSON only: {"tags":["..."],"category":"..."}. Choose tags ONLY from the provided list; category is a short free-text label.' },
            { role: 'user', content: `Available tags: ${JSON.stringify(taxonomy.map(t => t.name))}\n\nSubject: ${thread.subject}\nCustomer message: ${lastBody}\nDraft reply: ${draftReply || ''}` },
        ], { maxTokens: 200, temperature: 0 });
        const raw = (result && result.content) || '';
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) return;
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed.tags) && parsed.tags.length) {
            const valid = new Set(taxonomy.map(t => t.name.toLowerCase()));
            const chosen = parsed.tags.filter(t => valid.has(String(t).toLowerCase())).slice(0, 5);
            if (chosen.length) await supportStore.setThreadTags(thread.id, chosen);
        }
        if (parsed.category) {
            await supportStore.updateThread(thread.id, { category: String(parsed.category).slice(0, 100) });
        }
    } catch (e) {
        log.warn('[SupportAI] auto-tag failed:', e.message);
    }
}

/**
 * Run the AI auto-responder for a thread. Caller decides whether to invoke
 * (typically right after createThread or after a requester reply while
 * status is still AI-handled).
 *
 * @param {string} threadId
 * @param {Support.ResponderOptions} [opts]
 * @returns {Promise<{ message: object, escalated: boolean, escalateReason: string|null, resolved?: boolean, mode?: string, sent?: boolean, confidence?: number } | null>}
 */
async function runAiAutoResponder(threadId, opts = {}) {
    let settled = false;

    try {
        const thread = await supportStore.getThread(threadId);
        if (!thread) {
            log.warn(`[SupportAI] Thread ${threadId} not found`);
            settled = true;
            return null;
        }

        const messages = await supportStore.getThreadMessages(threadId, { includeInternal: false });
        if (!messages.length) {
            log.warn(`[SupportAI] Thread ${threadId} has no messages yet`);
            settled = true;
            return null;
        }
        const lastRequester = [...messages].reverse().find(m => m.author_kind === 'requester');
        if (!lastRequester) {
            settled = true;
            return null;
        }

        const cfg = await _resolveEffectiveConfig(thread, opts);
        if (cfg.replyMode === 'off') {
            // No model of any kind: no reply, no KB search, no tagging.
            await handoff.handOffAiOff(thread);
            settled = true;
            return null;
        }
        if (!cfg.agentId) {
            await handoff.escalate(threadId, 'AI not configured', {
                systemMessage: 'AI auto-responder is not configured (no agent selected). Escalated to staff.',
            });
            settled = true;
            return null;
        }

        await supportStore.updateThread(threadId, { status: 'ai_responding' });

        const aiUserId = opts.aiUserId || `support-ai:${thread.inbox_id || 'co'}:${thread.id}`;

        // Run KB search + agent loop. A hard agent error escalates (legacy) /
        // surfaces to the caller.
        let composed;
        try {
            composed = await _composeAiReply({ thread, messages, lastRequester, cfg, aiUserId });
        } catch (e) {
            log.error('[SupportAI] _composeAiReply failed:', e.message);
            await handoff.escalate(threadId, `ai_error: ${e.message}`, {
                systemMessage: `AI auto-responder failed (${e.message}). Escalated to staff.`,
            });
            settled = true;
            return null;
        }

        const { finalBody, escalated, escalateReason, aiResolved, citations, modelUsed, topScore, kbCount, actionStatusChanged } = composed;

        // Reply-mode gate — decide deliver vs. human-review draft. Legacy (Bee
        // Flow's own company inbox) always yields a deliverable message; the
        // route SMTP-sends it. Tenant inboxes pick per inbox config.
        const mode = cfg.replyMode || 'legacy';
        let wantsDraft;
        if (mode === 'legacy') wantsDraft = false;
        else if (mode === 'draft') wantsDraft = true;
        else if (mode === 'auto_confident') wantsDraft = escalated || topScore < cfg.autoresolveThreshold;
        else /* autonomous */ wantsDraft = escalated;

        const aiMsg = await supportStore.appendMessage({
            threadId,
            authorKind: 'ai',
            authorDisplay: mode === 'legacy' ? 'Bee Flow AI' : 'AI assistant',
            body: finalBody,
            // The company inbox has no mailbox to hold a draft back: its
            // requester reads the thread itself, so a draft there is a note
            // only staff see.
            internalNote: !!(cfg.companyInbox && wantsDraft),
            kbCitations: citations,
            aiModel: modelUsed,
            aiConfidence: kbCount ? Math.min(1, topScore) : null,
            // Tenant inboxes carry delivery intent on the message: 'queued' →
            // caller (sync engine / route) sends via the mailbox then flips it
            // to {ok:true}; 'draft' is never delivered. Legacy leaves it null
            // (route SMTP-sends + records status separately).
            emailSendStatus: mode === 'legacy' ? null : { state: wantsDraft ? 'draft' : 'queued' },
        });

        await handoff.recordEvent({
            threadId,
            actorUserId: null,
            actorKind: 'ai',
            action: wantsDraft ? 'ai_draft' : 'ai_reply',
            payload: {
                model: modelUsed, mode,
                escalated, resolved: aiResolved,
                escalateReason: escalated ? (escalateReason || 'low_confidence') : null,
                citationCount: citations.length, confidence: topScore,
            },
        });

        if (actionStatusChanged) {
            // An action tool already moved the ticket to its intended status; just
            // flag AI handling and leave that status in place (no clobber).
            await supportStore.updateThread(threadId, { ai_handled: true });
        } else if (wantsDraft) {
            // Human reviews + sends. Same transition as an escalation
            // (awaiting_agent + auto-assign) but nothing is sent to the customer.
            await supportStore.updateThread(threadId, {
                status: 'awaiting_agent',
                ai_handled: true,
                ai_escalated_reason: escalated ? (escalateReason || 'low_confidence') : null,
            });
            try { await handoff.maybeAutoAssign(threadId); } catch (e) { log.warn('[SupportAI] auto-assign failed:', e.message); }
        } else if (escalated) {
            await handoff.escalate(threadId, escalateReason || 'low_confidence');
        } else if (aiResolved) {
            await supportStore.updateThread(threadId, {
                status: 'resolved',
                resolved_at: new Date().toISOString(),
                ai_handled: true,
                ai_escalated_reason: null,
            });
            await handoff.recordEvent({
                threadId, actorUserId: null, actorKind: 'ai',
                action: 'resolved', payload: { by: 'ai', awaitingCustomerConfirmation: true },
            });
        } else {
            await supportStore.updateThread(threadId, {
                status: 'awaiting_user',
                ai_handled: true,
                ai_escalated_reason: null,
            });
        }

        // Fire-and-forget tag + category suggestion (never blocks the reply).
        Promise.resolve().then(() => _autoTag(thread, lastRequester.body, finalBody)).catch((e) => bestEffort('services/supportAiResponder:runAiAutoResponder', e));

        // Reflect a tool-driven resolve so the caller fires KB-ingest / delivery.
        let resolvedOut = aiResolved;
        if (actionStatusChanged) {
            const fresh = await supportStore.getThread(threadId).catch((e) => fallback('services/supportAiResponder:runAiAutoResponder#2', e, null));
            if (fresh && fresh.status === 'resolved') resolvedOut = true;
        }

        settled = true;
        return { message: aiMsg, escalated, escalateReason, resolved: resolvedOut, mode, sent: !wantsDraft, confidence: topScore };
    } catch (outerErr) {
        // Catch-all — any unexpected throw (DB hiccup, bad config, etc.).
        log.error('[SupportAI] runAiAutoResponder unexpected error:', outerErr.message);
        try {
            await handoff.escalate(threadId, `ai_error: ${outerErr.message}`, {
                systemMessage: `AI auto-responder crashed (${outerErr.message}). Escalated to staff.`,
            });
        } catch (err) { log.warn('escalation after an AI responder crash failed', err); }
        settled = true;
        return null;
    } finally {
        // Belt-and-braces: if we somehow exited without transitioning out of
        // `ai_responding`, force-escalate so no thread is stuck.
        if (!settled) {
            try {
                const t = await supportStore.getThread(threadId);
                if (t && t.status === 'ai_responding') {
                    await handoff.escalate(threadId, 'unexpected_exit', {
                        systemMessage: 'AI auto-responder exited unexpectedly. Escalated to staff.',
                    });
                }
            } catch (err) { log.warn('escalation after an unexpected AI responder exit failed', err); }
        }
    }
}
module.exports = { runAiAutoResponder, init, AI_OFF_REASON };

/**
 * @typedef {{ agentId?: string|null, kbIds?: string[], replyMode?: string, companyInbox?: boolean, autoresolveThreshold?: number, v2Enabled?: boolean, toolsEnabled?: boolean, enabledToolIds?: string[], operatorUserId?: string|null, operatorOrgId?: string|null, orgId?: string|null }} SupportAiConfig
 * @typedef {NonNullable<Awaited<ReturnType<typeof supportStore.getThread>>>} SupportThread
 * @typedef {Awaited<ReturnType<typeof supportStore.getThreadMessages>>} SupportMessages
 */
