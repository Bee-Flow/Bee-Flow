// @typecheck
/**
 * Grounding for an ai_step (moved verbatim out of execAi.js): personal
 * memory, knowledge bases and skills. Each helper is best-effort and
 * collapses to "no grounding" on failure.
 *
 * `deps` (the last argument of each grounding helper) carries what sits in
 * the server's large import cycle: execAi.js requires it and hands it over
 * (lazy getters for the lazy requires), so this module stays out of the cycle
 * (lint:scc-ratchet) and nothing loads earlier than before.
 */

const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');
const { noteRunWarning } = require('./runWarnings');
const { handleOf } = require('../kb/queryLog/hook.mts');

// ── Knowledge Base grounding (BFSF-410) ─────────────────────────────────────
//
// A single upfront search per step run, injected into the system prompt as
// "Reference material:" — the App Studio ai_generate/ai_extract pattern
// (appStudio/aiRuntime.groundWithKB, itself layered on
// core/agentRuntime/knowledgeSearch's quickKBSearch), deliberately NOT an
// agentic kb_search/kb_fetch tool-call loop: simpler, cheaper, and it fits an
// unattended/scheduled step better than chat's multi-turn pattern.
//
// quickKBSearch performs NO tenant filtering of its own — its access boundary
// IS the id list it is handed, on the documented assumption that the caller
// already authorized every id (core/kb/localKBIngest.js: "Access is already
// gated by kb_ids upstream"). knowledgeBaseIds is authored data (or an MCP
// builder_update_step patch) that could in principle name any knowledge base
// in the system, so every id is re-checked against ctx.userId/ctx.orgId here
// before it ever reaches the search — the same defence-in-depth stance
// execIntegrationAction takes on step.tool above, just for a read instead of a
// dispatch. `core/kb/kbVisibility` holds that check, shared with every other
// retrieval surface so they cannot drift apart.
const AI_STEP_KB_TOP_K = 6;      // mirrors appStudio/aiRuntime.groundWithKB's default
const MAX_AI_STEP_KB_IDS = 10;   // mirrors appStudio/aiRuntime.MAX_KB_IDS

/**
 * Narrow a step's knowledgeBaseIds down to the ones the AUTOMATION OWNER
 * (ctx.userId, in ctx.orgId) may actually read.
 *
 * The decision itself lives in `core/kb/kbVisibility`, which is where every
 * other retrieval surface now asks it. Sharing the function is the point: this
 * one must not pass admin organisations (`adminOrgIds`) through, or an automation owned by an org admin
 * would ground itself on any base in the organisation — including a colleague's
 * unfinished draft — and the run log would say the automation had read it. The admin
 * bypass belongs to a management screen, not to a retrieval.
 *
 * A foreign or stale id is DROPPED with a warning, never thrown: one bad id in
 * the list must not fail the whole step, and it must never silently be
 * searched either.
 */
async function resolveAllowedKnowledgeBaseIds(kbIds, ctx, deps = null) {
    const list = Array.isArray(kbIds)
        ? [...new Set(kbIds.filter((id) => typeof id === 'string' && id))].slice(0, MAX_AI_STEP_KB_IDS)
        : [];
    if (!list.length) return [];
    const { filterKbIdsForUser } = deps && deps.kbVisibility ? deps.kbVisibility() : require('../kb/kbVisibility');
    return filterKbIdsForUser(list, {
        userId: ctx.userId,
        // Always a Set. `canUserAccessKB` reads a null as super-admin, and a
        // scheduled run has no request to fall back on.
        orgIds: ctx.orgId ? new Set([ctx.orgId]) : new Set(),
        userGroups: Array.isArray(ctx.userGroupIds) ? ctx.userGroupIds : [],
        context: 'automation_ai_step',
    });
}


/**
 * Personal memory grounding for an ai_step (`step.useMemory === true`).
 *
 * Searches the AUTOMATION OWNER's user_memories (ctx.userId — an automation has no
 * app-level owner) with the step's interpolated prompt and returns the same
 * "## Active Memory" block chat agents receive, scrubbed of literal PII by the
 * read-time guard. Everything is best-effort: no memories, a store error, or a
 * scrub failure all collapse to '' so the step runs exactly as it did before
 * the flag existed. Never runs for dry-run-only concerns: reads are harmless,
 * so dry runs ground too — that is how the builder sees what the model sees.
 */
async function groundAiStepWithMemory(step, ctx, promptText, deps) {
    if (step?.useMemory !== true || !ctx?.userId) return '';
    try {
        // The same gate chat uses: user switch, org switch. There is no chat, so
        // no per-chat flags; the automation owner's own switch still applies.
        const policy = await deps.resolveMemoryPolicy({ userId: ctx.userId, orgId: ctx.orgId || null });
        if (!policy.read) {
            log.info(`[AutomationRunner] ai_step memory grounding skipped (${policy.reason})`);
            return '';
        }
        const memoryStore = deps.memoryStore();
        const mems = await memoryStore.findRelevantMemories(ctx.userId, null, String(promptText || step.prompt || '').slice(0, 2000), 400, null, { includeGeneral: true, includeSensitive: policy.sensitive === true });
        if (!Array.isArray(mems) || mems.length === 0) return '';
        let block = memoryStore.formatMemoriesForPrompt(mems);
        if (!block) return '';
        try {
            // Gated exactly like the chat paths: scrub when the org's Privacy
            // Shield is on or PII detection is enabled globally.
            const { resolveOrgShield, resolveUserShield } = require('../privacy/orgShield');
            const shield = ctx.orgId ? await resolveOrgShield(ctx.orgId) : null;
            const orgShield = shield?.applyToAutomations !== false && shield
                || await resolveUserShield(ctx.userId, { allowImplicitDefault: !ctx.orgId });
            const scrubEnabled = !!orgShield?.enabled || !!(await deps.aiAgent().getAIConfig())?.piiDetectionEnabled;
            if (scrubEnabled) {
                const { scrubMemoryContext } = deps.scrubMemoryContext();
                // Returns { scrubbed, replacedCategories } — not the string.
                const result = await scrubMemoryContext(block, orgShield);
                if (result?.replacedCategories?.length > 0) block = result.scrubbed;
            }
        } catch (err) {
            if (require('../privacy/shieldAvailability').isShieldUnavailable(err)) return '';
            fallback('core/automationRunner/aiStepGrounding:groundAiStepWithMemory', err);
        }
        return block ? `\n\n${block}` : '';
    } catch (e) {
        log.warn(`[AutomationRunner] ai_step memory grounding skipped: ${/** @type {Error} */ (e).message}`);
        return '';
    }
}

/**
 * Search this step's grounded knowledge bases and return a context block to
 * inject into the system prompt (empty when nothing qualifies).
 *
 * A dry run SEARCHES TOO (RM-6). The search is a read, like the read tools
 * a dry run already executes live, and the model is called for real in a dry
 * run anyway: without the material it answers a different question, and a
 * switch behind it takes a branch the live run never would (the dry-run
 * honesty rule, ./execCode.js header). Never throws: a broken search stack
 * degrades to "no grounding" rather than failing the step, and says so with
 * `unavailable: true` so a dry run can label its answer (execAi).
 * @param {string} _mode  kept for the callers; the search runs in every mode
 */
async function groundAiStepWithKB(step, ctx, query, _mode, kbIds = null, deps) {
    // KB query log: real runs only; a dry run is the builder testing, not somebody using the base.
    const queryLog = _mode === 'dry_run' ? null : {
        channel: /** @type {const} */ ('automation_ai_step'),
        channelRef: { automationId: ctx.automationId || null, runId: ctx.runId || null, stepId: step.id || null },
        orgId: ctx.orgId || null, userId: ctx.userId || null,
    };
    // The list comes from the caller. On an agent step that is the UNION of the bases
    // of the step and those of the agent (aiStepAgent.knowledgeBaseIdsForStep), and that
    // whole union goes through the same per-asker filter below. Otherwise an automation
    // owner would read via a colleague's agent into bases he may not see himself.
    // Without a list it stays the step's own bases.
    const ids = Array.isArray(kbIds) ? kbIds : (Array.isArray(step.knowledgeBaseIds) ? step.knowledgeBaseIds : []);
    if (!ids.length) return { context: '', chunks: [] };
    try {
        const allowedKbIds = await resolveAllowedKnowledgeBaseIds(ids, ctx, deps);
        if (!allowedKbIds.length) return { context: '', chunks: [] };
        const { quickKBSearch } = deps.knowledgeSearch();
        const chunks = await quickKBSearch(ctx.userId, allowedKbIds, query, { topK: AI_STEP_KB_TOP_K, log: queryLog });
        const queryLogHandle = handleOf(chunks);
        if (!chunks || !chunks.length) return { context: '', chunks: [], queryLogHandle };
        const context = chunks.map((c, i) => `[[${i + 1}]] ${c.title || 'KB'}\n${c.content || ''}`).join('\n\n');
        return { context, chunks, queryLogHandle };
    } catch (e) {
        log.warn(`[AutomationRunner] ai_step ${step.id}: KB grounding failed (${/** @type {Error} */ (e).message}) — continuing without it`);
        return { context: '', chunks: [], unavailable: true };
    }
}

/**
 * Skill injection for an AI step (R2).
 *
 * The step skills go along as `attached` and the agent's skills as `session`:
 * `mergeSkillIds` keeps attached at the front and then cuts off at the cap, so the
 * skill the author chose on THIS step leads, in order and in the cap, without the
 * shared function needing to know anything about automations.
 *
 * `orgId` is the tenant boundary of `getSkillsByIds`: without an org,
 * `buildSkillInjection` silently returns nothing, and that "silently" is exactly the
 * kind of thing that costs you half a day, which is why it is said out loud here.
 * Everything is best-effort: a broken skill lookup must not derail a step.
 */
async function groundAiStepWithSkills(step, ctx, binding, preloadedSkills = null, deps) {
    const empty = { systemPromptAddendum: '', tools: [], startsAutomations: false };
    const { skillIdsForStep } = deps.aiStepAgent();
    const { attachedSkillIds, sessionSkillIds, agentSkillIds } = skillIdsForStep(step, binding);
    if (!attachedSkillIds.length && !sessionSkillIds.length) return empty;
    if (!ctx.orgId) {
        log.warn(`[AutomationRunner] ai_step ${step.id}: skills skipped — this run has no organisation context`);
        return empty;
    }
    try {
        const { buildSkillInjection } = deps.skillInjection();
        const injection = await buildSkillInjection({
            attachedSkillIds,
            sessionSkillIds,
            // The ids the bound agent brings in: an agent-only skill counts only there.
            agentSkillIds,
            orgId: ctx.orgId,
            // De VRAGER is de automation-eigenaar: een persoonlijke skill van de
            // agent-eigenaar valt daarmee vanzelf weg (stores/skillStore.js).
            userId: ctx.userId,
            agentId: binding ? binding.agentId : null,
            // The "last used" row belongs to this automation, not to a chat.
            conversationId: ctx.automationId || null,
            // Handoff 5: the rows execAi already loaded (aiStepSkills), in
            // run order, so the leading skill also comes first in the prompt.
            ...(Array.isArray(preloadedSkills) ? { preloadedSkills } : {}),
        });
        return {
            systemPromptAddendum: injection.systemPromptAddendum || '',
            tools: Array.isArray(injection.tools) ? injection.tools : [],
            // Does `activate_skill` carry an AUTOMATION START here? A skill with an
            // `automationId` has no text body: `executeActivateSkill` runs
            // `executeAutomation(..., mode: 'live')`. That is the same act that
            // `startAutomations` governs, so that switch decides on it. Otherwise a step
            // with all three permissions OFF would still get a tool with which the model
            // starts an automation live.
            startsAutomations: Array.isArray(injection.automationSkillIds)
                ? injection.automationSkillIds.length > 0
                // An older (or stubbed) injection does not say so. Unknown narrows: then the
                // tool counts as an automation starter.
                : true,
        };
    } catch (e) {
        log.warn(`[AutomationRunner] ai_step ${step.id}: skill injection failed (${/** @type {Error} */ (e).message}) — continuing without it`);
        return empty;
    }
}

/**
 * Knowledge base, personal memory and skill grounding for the system prompt
 * of one AI step (execAi), with `kbUnavailable` when the step names bases but
 * the search could not run.
 * @param {{ step: GroundingStep, ctx: GroundingCtx, mode: string, promptText: string,
 *   agent: { agentBinding: unknown, knowledgeBaseIdsForStep: (step: unknown, binding: unknown) => string[],
 *     skillGrants: { kbIds: string[] }, skillCtx: { loaded?: boolean, skills?: unknown } } }} call
 * @param {GroundingDeps} deps
 */
async function groundAiStep({ step, ctx, mode, promptText, agent }, deps) {
    const { agentBinding, knowledgeBaseIdsForStep, skillGrants, skillCtx } = agent;
    // Knowledge Base grounding — one search keyed off ctx.userId/ctx.orgId
    // (never an app-level owner: an automation has none), queried with this
    // step's own interpolated prompt. See groundAiStepWithKB above.
    const kbIdsForStep = [...new Set([...knowledgeBaseIdsForStep(step, agentBinding), ...skillGrants.kbIds])];
    const kbGround = await groundAiStepWithKB(step, ctx, promptText, mode, kbIdsForStep, deps);
    const kbBlock = kbGround.context ? `\n\nReference material:\n${kbGround.context}` : '';
    // Personal memory grounding (step.useMemory) — the automation OWNER's
    // user_memories, keyed off ctx.userId like the KB search above. Rides in
    // the same slot as the KB block so the safety tail still closes the prompt.
    const memoryBlock = await groundAiStepWithMemory(step, ctx, promptText, deps);
    // Skills — the step's own first (leading), then the agent's.
    const skillGround = await groundAiStepWithSkills(step, ctx, agentBinding, skillCtx.loaded ? skillCtx.skills : null, deps);
    return {
        kbBlock, memoryBlock, skillGround, skillBlock: skillGround.systemPromptAddendum || '',
        // The step names bases but the search could not run: the answer was
        // made without the material a live run would (probably) have had.
        kbUnavailable: !!kbGround.unavailable,
        // KB query log: the handle of the step's search and the passages it cites, for execAi.
        queryLogHandle: kbGround.queryLogHandle || null,
        kbCitations: (kbGround.chunks || []).map((c) => ({ title: c.title ?? null, score: c.score ?? null, documentId: c.document_id ?? null, chunkId: c.chunk_id ?? c.id ?? null, knowledgeBaseId: c.kb_id ?? null })),
    };
}

/**
 * A dry-run answer the model gave WITHOUT the knowledge it was meant to read
 * (RM-6): labelled `_dryRunNoKnowledge` (when the answer is a record), flagged
 * synthesised and named in the run's warnings (always, so a plain-text answer
 * is labelled too), so it never silently decides a branch the live run would
 * decide otherwise.
 * @template {{ output?: unknown }} R
 * @param {R} result
 * @param {{ id?: string }} step
 * @param {{ _templateWarnings?: unknown }} runState
 */
function markNoKnowledge(result, step, runState) {
    noteRunWarning(runState, `${step.id}: the knowledge base search was unavailable in this dry run, so the AI answer was made without its reference material; a live run may answer differently.`);
    const out = result.output;
    return {
        ...result,
        output: out && typeof out === 'object' && !Array.isArray(out) ? { ...out, _dryRunNoKnowledge: true } : out,
        dryRunSynthesised: true,
        dryRunFallback: 'no_knowledge',
    };
}

module.exports = {
    AI_STEP_KB_TOP_K,
    MAX_AI_STEP_KB_IDS,
    resolveAllowedKnowledgeBaseIds,
    groundAiStepWithMemory,
    groundAiStepWithKB,
    groundAiStepWithSkills,
    groundAiStep,
    markNoKnowledge,
};

/**
 * What execAi hands over (lazy getters for the lazy requires).
 * @typedef {{ resolveMemoryPolicy: typeof import('../memory/memoryPolicy').resolveMemoryPolicy,
 *   memoryStore: () => typeof import('../../stores/memoryStore'),
 *   aiAgent: () => typeof import('../aiAgent'),
 *   scrubMemoryContext: () => typeof import('../memory/scrubMemoryContext'),
 *   knowledgeSearch: () => typeof import('../agentRuntime/knowledgeSearch'),
 *   aiStepAgent: () => typeof import('./aiStepAgent'),
 *   skillInjection: () => typeof import('../tools/skillInjection'),
 *   kbVisibility?: () => Pick<typeof import('../kb/kbVisibility'), 'filterKbIdsForUser'> }} GroundingDeps
 * @typedef {import('./aiStepAgent').AgentAiStep & { id?: string, useMemory?: unknown, prompt?: string }} GroundingStep
 * @typedef {{ userId?: string, orgId?: string|null, userGroupIds?: string[], automationId?: string|null, runId?: string|null }} GroundingCtx
 */
