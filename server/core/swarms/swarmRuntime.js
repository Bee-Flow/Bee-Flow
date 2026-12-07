/**
 * Swarm Runtime — phased multi-agent orchestrator built on the direct-chat
 * tool stack.
 *
 * Each worker is a direct-chat-style LLM agent: same adapter, same tools
 * (components + integrations + MCP, via buildDirectChatToolStack), same
 * dispatcher (toolDispatcher.executeTool). Workers run in parallel within
 * a phase; phases run sequentially; the final phase is a single synthesiser
 * whose tokens stream as ordinary `content` events so the regular chat
 * renderer handles the answer.
 *
 * v2 ships one built-in swarm — `builtin:research_swarm` — with a fixed
 * worker manifest (3 parallel researchers + 1 synthesiser). The runtime is
 * already generic over manifests, so v3 can drop in a dynamic LLM planner
 * (mirroring Flow's bootstrap) without touching anything else here.
 *
 * Hive Mind: a per-conversation shared bag of structured findings
 * persisted in `direct_conversations.meta_json.hiveMind`. Researcher
 * workers' summaries land in it; the synthesiser reads them all.
 */
// @typecheck
const crypto = require('crypto');
const { mapWithConcurrency } = require('../../utils/concurrencyUtil');
const { resolveModelForTier } = require('../llm/modelResolver');
const { getProviderForModel } = require('../aiAgent');
const { getAdapter } = require('../providers');
const { buildDirectChatToolStack } = require('../tools/directChatToolStack');
const { streamWorkerRound, runWorkerToolCalls } = require('./swarmWorkerRound');
const dlpRunner = require('../dlp/dlpRunner');
const { buildTokenPreservationAddendum } = require('../dlp/tokenPreservationPrompt');
const { addWebSearch } = require('../webSearch/searchCard.mts');

// ─── Built-in registry ───────────────────────────────────────────────────

const BUILTINS = {
    'builtin:research_swarm': require('./builtins/researchSwarm'),
};
const log = require('../../telemetry/log');
const { fallback, bestEffort } = require('../../utils/bestEffort');

function loadSwarmById(id) {
    if (!id || typeof id !== 'string') return null;
    if (BUILTINS[id]) return BUILTINS[id];
    return null;
}

function listAvailableSwarms() {
    return Object.values(BUILTINS).map(b => ({ ...b.MANIFEST }));
}

// ─── Hive Mind ───────────────────────────────────────────────────────────

function emptyHiveMind() {
    return { entries: [], updatedAt: null };
}

function appendHiveMindEntry(hive, entry) {
    if (!hive || !entry) return hive;
    hive.entries.push({
        at: Date.now(),
        byWorker: entry.byWorker || 'system',
        kind: entry.kind || 'note',
        title: entry.title || '',
        body: entry.body || '',
    });
    hive.updatedAt = Date.now();
    return hive;
}

function renderHiveMindForPrompt(hive, { excludeByWorker = null } = {}) {
    if (!hive || !Array.isArray(hive.entries) || hive.entries.length === 0) {
        return '(empty — you are the first worker to write to it)';
    }
    return hive.entries
        .filter(e => excludeByWorker == null || e.byWorker !== excludeByWorker)
        .map((e, i) => {
            const head = `## [${i + 1}] ${e.title || e.kind} — by ${e.byWorker}`;
            return `${head}\n${e.body}`;
        })
        .join('\n\n');
}

// ─── Worker execution ────────────────────────────────────────────────────

const MAX_TOOL_ROUNDS_PER_WORKER = 8;

/**
 * Resolve the model + adapter the worker should use for this run.
 * Falls back to the conversation-level synthesiser model when the worker's
 * tier can't be resolved.
 */
async function resolveWorkerModel({ worker, fallbackModelId, userOrgId, userId }) {
    const tier = worker.tier || 'auto';
    let modelId = fallbackModelId;
    try {
        const resolved = await resolveModelForTier(`tier:${tier === 'auto' ? 'fast' : tier}`, {
            userOrgId, userId, fallbackTier: 'fast',
        });
        if (resolved) modelId = resolved;
    } catch (err) { fallback('core/swarms/swarmRuntime:resolveWorkerModel', err); /* fall back to fallbackModelId */ }

    const config = await getProviderForModel(modelId);
    const adapter = getAdapter(config.providerType, (config.url || '').replace(/\/+$/, ''));
    return {
        modelId,
        adapter,
        apiKey: config.apiKey,
        apiUrl: (config.url || '').replace(/\/+$/, ''),
        config,
    };
}

/** Seed / update a worker's card on the live run snapshot (no-op without one). */
function setWorkerCard(runSnapshot, workerId, fields) {
    if (runSnapshot?.workers?.[workerId]) Object.assign(runSnapshot.workers[workerId], fields);
}

/** A worker that ended in failure: its card, its event, its outcome. */
function failWorker({ worker, workerId, send, runSnapshot, startedAt }, error) {
    const durationMs = Date.now() - startedAt;
    setWorkerCard(runSnapshot, workerId, { status: 'failed', error, durationMs });
    send('swarm_worker_completed', { workerId, role: worker.role, status: 'failed', error, durationMs });
}

/**
 * The worker's opening messages: its system prompt with the Hive Mind
 * written by its siblings and the token-preservation addendum, then the
 * user's request.
 */
function workerMessages({ worker, workerId, hive, userMessage, conversationId }) {
    const hiveBlock = renderHiveMindForPrompt(hive, { excludeByWorker: workerId });
    const baseSystemPrompt = [
        worker.systemPrompt || '',
        '',
        '── HIVE MIND (shared scratchpad written by sibling workers) ──',
        hiveBlock,
        '',
        '── User request ──',
        '(Reply by completing your specific role. Use the tools available — they are the same integrations the user has in direct chat. When you have enough material to deliver your role\'s output, stop calling tools and write your final response.)',
    ].join('\n');
    const _convTokenMap = dlpRunner.getConversationTokenMap(conversationId);
    const systemPrompt = baseSystemPrompt + buildTokenPreservationAddendum(_convTokenMap);
    return [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
    ];
}

/**
 * The tool-call loop with real token streaming: adapter.stream() pipes
 * deltas through the round callback (./swarmWorkerRound); tool calls are
 * accumulated and, once the stream ends, dispatched in parallel; the loop
 * continues until the model produces a tool-call-free response, whose text
 * is the worker's output. A stream error throws.
 */
async function runWorkerLoop(w, messages, toolHistory) {
    for (let round = 0; round < MAX_TOOL_ROUNDS_PER_WORKER; round++) {
        const r = await streamWorkerRound(w, messages);
        if (r.error) {
            log.error(`[Swarm/${w.workerId}] stream error round ${round}: ${r.error}`);
            throw new Error(r.error);
        }
        log.info(`[Swarm/${w.workerId}] round ${round}: ${r.text.length} text chars, ${r.toolCalls.length} tool calls`);

        if (r.toolCalls.length === 0) {
            // No more tools — this round's text IS the final output. The
            // tokens already streamed live via the callback; we just
            // record the buffer so persistence + Hive Mind have it.
            return r.text;
        }

        // Echo the assistant message (including any text emitted alongside
        // tool calls) so the model has full conversational history.
        messages.push({
            role: 'assistant',
            content: r.text || null,
            tool_calls: r.toolCalls,
        });
        await runWorkerToolCalls(w, r.toolCalls, messages, toolHistory);
    }
    return '';
}

/**
 * Execute one worker — tool-call loop, then stream the final response.
 * Streamed tokens go to either `swarm_worker_content` (research workers)
 * or ordinary `content` (the synthesiser worker).
 */
async function runWorker({
    worker,
    userMessage,
    hive,
    send,
    tools,
    toolContext,
    fallbackModelId,
    userOrgId,
    userId,
    isSynthesiser = false,
    runSnapshot = null,
    swarmRunId = null,
    organizationId = null,
    conversationId = null,
    shield = null,
}) {
    const startedAt = Date.now();
    const workerId = worker.id;
    // Seed the snapshot entry early so a model-resolution failure still
    // shows up as a failed worker card after refresh.
    if (runSnapshot) {
        runSnapshot.workers[workerId] = {
            workerId,
            role: worker.role,
            name: worker.name,
            tier: worker.tier || 'auto',
            modelId: null,
            status: 'running',
            content: '',
            tools: [],
            startedAt,
            durationMs: null,
            error: null,
        };
    }
    const card = { worker, workerId, send, runSnapshot, startedAt };

    let model;
    try {
        model = await resolveWorkerModel({ worker, fallbackModelId, userOrgId, userId });
    } catch (err) {
        failWorker(card, `Model resolution failed: ${err.message}`);
        return { workerId, role: worker.role, status: 'failed', error: err.message };
    }

    setWorkerCard(runSnapshot, workerId, { modelId: model.modelId });

    send('swarm_worker_started', {
        workerId, role: worker.role, name: worker.name,
        tier: worker.tier || 'auto', modelId: model.modelId,
    });

    // Filter the global tool stack down to this worker's allowlist (if any).
    // Empty allowlist = all tools available; tagged allowlist = whitelist.
    const allowed = Array.isArray(worker.toolAllowlist) && worker.toolAllowlist.length > 0
        ? new Set(worker.toolAllowlist)
        : null;
    const workerTools = allowed
        ? tools.filter(t => allowed.has(t.function.name))
        : tools;

    const messages = workerMessages({ worker, workerId, hive, userMessage, conversationId });

    // The Privacy Shield's tool block lists apply to a worker's tools as they
    // do in the agent loop (BFSF-354); rules in core/privacy/toolPiiGate.js.
    const toolPiiGate = require('../privacy/toolPiiGate');
    const logShieldEvent = (fields) => {
        require('../../stores/guardrailEventStore').logGuardrailEvent({
            organization_id: organizationId || null,
            user_id: userId || null,
            agent_name: worker.name || workerId,
            conversation_id: conversationId || null,
            ...fields,
            source: 'swarm',
            model: model.modelId,
        }).catch((e) => bestEffort('core/swarms/swarmRuntime:logShieldEvent', e));
    };
    const w = {
        ...card, model, isSynthesiser, userId, swarmRunId, organizationId, conversationId,
        workerTools, toolContext, shield, logShieldEvent, toolPiiGate,
        // Per-round usage, accumulated so one row per worker stream call is logged.
        totals: { usage: null },
    };

    const collectedToolHistory = [];
    let finalText = '';
    try {
        finalText = await runWorkerLoop(w, messages, collectedToolHistory);
    } catch (err) {
        failWorker(card, err.message);
        return { workerId, role: worker.role, status: 'failed', error: err.message, content: finalText };
    }

    // Researchers append a Hive Mind entry. The synthesiser doesn't (its
    // output already streamed live as the assistant reply).
    if (!isSynthesiser && finalText) {
        appendHiveMindEntry(hive, {
            byWorker: workerId,
            kind: 'finding',
            title: `${worker.name} (${worker.role})`,
            body: finalText,
        });
    }

    const durationMs = Date.now() - startedAt;
    setWorkerCard(runSnapshot, workerId, { status: 'done', durationMs });
    send('swarm_worker_completed', {
        workerId, role: worker.role, status: 'done',
        durationMs,
        toolCount: collectedToolHistory.length,
    });
    return { workerId, role: worker.role, status: 'done', content: finalText, toolHistory: collectedToolHistory };
}

// ─── Run a turn ──────────────────────────────────────────────────────────

/**
 * Execute one swarm turn for a chat conversation.
 *
 * Required args:
 *   swarmId, message, hiveMind, send, userId, session, fallbackModelId
 *
 * Optional:
 *   userOrgId, isAdmin, resolvedTier (for tier-tools filtering)
 */
async function runSwarmTurn({
    swarmId,
    message,
    hiveMind: incomingHive,
    send,
    userId,
    session = null,
    isAdmin = false,
    fallbackModelId,
    userOrgId = null,
    resolvedTier = 'swarm',
    organizationId = null,
    conversationId = null,
}) {
    const entry = loadSwarmById(swarmId);
    if (!entry) {
        const err = new Error(`Unknown swarm id: ${swarmId}`);
        err.code = 'SWARM_NOT_FOUND';
        throw err;
    }
    const { MANIFEST, getWorkerManifest } = entry;
    const hive = incomingHive && typeof incomingHive === 'object' && Array.isArray(incomingHive.entries)
        ? incomingHive
        : emptyHiveMind();

    const startedAt = Date.now();
    // Group every worker's usage row under one id so per-swarm spend is queryable.
    const swarmRunId = crypto.randomUUID();
    send('swarm_started', {
        swarmId: MANIFEST.id,
        swarmName: MANIFEST.name,
        phases: MANIFEST.phases,
        swarmRunId,
    });

    // Live snapshot of the run — mirrors the shape useChatEngine builds
    // from SSE events on the assistant message. Persisted server-side so
    // a page refresh re-renders the timeline without replaying SSE.
    const runSnapshot = {
        state: 'running',
        swarmId: MANIFEST.id,
        swarmName: MANIFEST.name,
        phases: MANIFEST.phases,
        phaseStates: {},
        workers: {},
        startedAt,
        durationMs: /** @type {number | null} */ (null),
    };

    // Build the directChat tool stack ONCE per turn — every worker shares
    // the same view of available integrations.
    const { tools, n8nOrgId } = await buildDirectChatToolStack({
        userId, session, isAdmin, resolvedTier,
    });
    // The web results cards of the workers' web searches (core/webSearch/searchCard.mts),
    // shown live and returned for the stored answer.
    /** @type {import('../webSearch/searchCard.mts').WebSearchCard[]} */
    const webSearches = [];
    const toolContext = {
        userId,
        session,
        userAuth: session?.user || null,
        n8nOrgId,
        send,    // some tools (image gen) stream their own SSE events
        onWebResults: (/** @type {import('../webSearch/searchCard.mts').WebSearchCard} */ card) => {
            const added = addWebSearch(webSearches, card);
            if (added) send('web_results', { search: added });
        },
    };
    // The resolved Privacy Shield, for its tool block lists (BFSF-354). Once
    // per turn; a failed lookup leaves the lists unapplied, as a missing
    // shield does in every other tool loop.
    let shield = null;
    try {
        const { resolveShieldFor } = require('../privacy/orgShield');
        shield = await resolveShieldFor({ orgId: organizationId || userOrgId || null, userId });
    } catch (e) {
        log.warn('[Swarm] Shield lookup failed; tool block lists not applied:', e.message);
    }

    // Resolve the per-turn worker manifest from the swarm's planner.
    // For v2 builtins this is a deterministic function; v3's dynamic
    // planner returns workers based on the user message.
    const phases = await getWorkerManifest({ message, hive });

    let lastResult = null;
    for (const phase of phases) {
        runSnapshot.activePhaseId = phase.id;
        runSnapshot.phaseStates[phase.id] = { status: 'active', startedAt: Date.now(), durationMs: null };

        send('swarm_phase_started', {
            phaseId: phase.id, phaseName: phase.name,
            workers: phase.workers.map(w => ({ id: w.id, role: w.role, name: w.name, tier: w.tier || 'auto' })),
        });
        const phaseStartedAt = Date.now();

        // Workers in a phase run in parallel via Promise.allSettled so a
        // single failure doesn't kill the rest of the phase.
        const settled = await Promise.allSettled(phase.workers.map(worker =>
            runWorker({
                worker,
                userMessage: message,
                hive,
                send,
                tools,
                toolContext,
                fallbackModelId,
                userOrgId,
                userId,
                isSynthesiser: !!phase.synthesiser,
                runSnapshot,
                swarmRunId,
                organizationId: organizationId || userOrgId || null,
                conversationId,
                shield,
            })
        ));

        const outcomes = settled.map((r, i) => r.status === 'fulfilled'
            ? r.value
            : { workerId: phase.workers[i].id, role: phase.workers[i].role, status: 'failed', error: r.reason?.message || 'unknown error' });
        lastResult = outcomes[outcomes.length - 1];

        const phaseDurationMs = Date.now() - phaseStartedAt;
        runSnapshot.phaseStates[phase.id] = { status: 'done', startedAt: phaseStartedAt, durationMs: phaseDurationMs };
        send('swarm_phase_completed', {
            phaseId: phase.id,
            durationMs: phaseDurationMs,
        });
    }

    runSnapshot.state = 'done';
    runSnapshot.durationMs = Date.now() - startedAt;
    send('swarm_completed', { paused: false, durationMs: runSnapshot.durationMs });
    return {
        paused: false,
        finalText: lastResult?.content || '',
        hiveMind: hive,
        snapshot: runSnapshot,
        webSearches,
    };
}

module.exports = {
    runSwarmTurn,
    loadSwarmById,
    listAvailableSwarms,
    emptyHiveMind,
    appendHiveMindEntry,
    mapWithConcurrency,
};

/**
 * @typedef {import('./swarmWorkerRound').SwarmWorker} SwarmWorker
 * @typedef {import('./swarmWorkerRound').SwarmSend} SwarmSend
 * @typedef {import('./swarmWorkerRound').RunSnapshot} RunSnapshot
 * @typedef {import('./swarmWorkerRound').WorkerCard} WorkerCard
 * @typedef {import('./swarmWorkerRound').WorkerMessage} WorkerMessage
 * @typedef {import('./swarmWorkerRound').WorkerRun} WorkerRun
 * @typedef {{ at: number, byWorker: string, kind: string, title: string, body: string }} HiveEntry
 * @typedef {{ entries: HiveEntry[], updatedAt: number | null }} HiveMind
 * @typedef {Awaited<ReturnType<typeof buildDirectChatToolStack>>['tools']} SwarmTools
 * @typedef {Awaited<ReturnType<typeof import('../privacy/orgShield').resolveShieldFor>>} SwarmShield
 */
