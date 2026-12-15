// @typecheck
/**
 * App Studio — server-side AI runtime.
 *
 * The single, thin place where App Studio's native AI features run their model
 * calls ACTS-AS-OWNER. Everything here resolves the app OWNER's model tier
 * (never the viewer's), calls the shared llmClient, grounds against the owner's
 * knowledge bases, extracts uploaded documents to text/vision, and logs real
 * token usage to the owner. It adds NO provider logic of its own — it composes
 * primitives that already exist:
 *
 *   - core/modelResolver         → owner tier map + per-tier options
 *   - core/llmClient             → chat / chatForcedTool (structured) / stream
 *   - core/attachmentExtractor   → PDF/Word/Excel/image → text or vision images
 *   - core/agentRuntime/knowledgeSearch (quickKBSearch) → RAG grounding
 *   - stores/usageStore          → owner-attributed usage/cost logging
 *
 * Callers (the ai_extract / ai_generate / kb_query executor steps and the chat
 * SSE endpoint) resolve the model ONCE via resolveOwnerModel() and pass it into
 * runStructured/runText/streamChat so extraction can key off the same model's
 * vision support and there is no double resolution.
 *
 * All model output is UNTRUSTED: structured results are coerced against the
 * declared schema and clamped; extracted document text is DATA, never
 * instructions (the system prompt says so).
 */

'use strict';

const llmClient = require('../core/llm/llmClient');
const { guardedAiCall, aiCallTimeoutMs } = require('./aiCallGuard.mts');
const { receiptFor, recordDocument, omitDocument } = require('./aiSourceReport.mts');
const { readDocument, newReport } = require('./aiDocumentRead.mts');
// The model rounds of a tool loop in the step's run log (records only; the loop runs as before).
const { observedLoopClient } = require('./runLog/roundTrace.mts');
// The owner-attributed ledger row of each call (aiRuntimeUsage.js).
const { usageEntry, logUsage } = require('./aiRuntimeUsage');
const log = require('../telemetry/log');
const { bestEffort, fallback } = require('../utils/bestEffort');

// ── Caps (defence-in-depth; the attachment quota is the real byte backstop) ──
const MAX_KB_IDS = 10;
// KB query cap = the old prompt cap: a 32k prompt must not make the embedding call fail and lose grounding.
const MAX_KB_QUERY_CHARS = 8000;
// Per-request document budget. MAX_DOCS was 8, which refused a real mailed
// order (an inkoopbestelbon + ten drawings); the real cost lever was never the
// count but the AGGREGATE budgets below, added when the count was raised.
const MAX_DOCS = 20;
const MAX_DOC_CHARS = 60000;   // per-document extracted text fed to the model
// Aggregate ceilings across ALL documents of one step. Chars ≈ 50k tokens of
// text. Bytes are RAW pdf bytes for native document blocks — base64 inflates
// by 4/3, so 16 MB becomes ~21 MB on the wire, safely under Anthropic's 32 MB
// request ceiling. Images are rasterised pages across every document.
const MAX_TOTAL_DOC_CHARS = 200000;
const MAX_TOTAL_DOC_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_DOC_IMAGES = 30;
const MAX_SYSTEM_CHARS = 24000;
// An ai_extract has no authorable prompt: these descriptions ARE the instruction.
const { MAX_AI_SCHEMA_FIELDS: MAX_SCHEMA_FIELDS, MAX_AI_SCHEMA_FIELD_DESC: MAX_SCHEMA_FIELD_DESC } = require('./componentSpecs/limits').LIMITS;
const MAX_EXTRACT_ROWS = 500;  // rows a single ai_extract may produce/insert

const { AI_SCHEMA_FIELD_TYPES: SCHEMA_FIELD_TYPES } = require('./componentSpecs/actionSpecsActionKinds');
const { cleanFieldShape, objectSchema } = require('./aiFieldShape.mts');
const { HARD_DEPTH_CAP } = require('./canonicalize/shared');

/**
 * Can this model be shown a picture?
 *
 * Resolved through the STORED provider type and its adapter — the same rule
 * modelSupportsNativeDocuments follows a few lines down, and for the same
 * reason: seeing is a property of the API, not of a model's name.
 *
 * A hand-copied regex drifts the way a copy
 * does: it listed `claude-sonnet-4` and a bare `claude-5`, and the model this
 * product actually ships with — `claude-sonnet-5` — matched neither. Every
 * photo in every App Studio AI step was therefore reduced to its OCR text
 * without a word in any log.
 *
 * The name check survives only as a FALLBACK, for a model that is attached to
 * no configured provider (getProviderForModel throws) or that resolves to the
 * generic OpenAI-compatible adapter, which answers `false` to everything.
 * Unlike native documents this fails OPEN: guessing "cannot see" blinds the
 * model on a task that may be entirely visual, while guessing "can see" costs
 * at worst one rejected request.
 * @param {string} modelId
 */
async function modelSupportsVision(modelId) {
    if (!modelId) return false;
    try {
        const { getProviderForModel } = require('../core/aiAgent');
        const { getAdapter, baseAdapter } = require('../core/providers');
        const cfg = await getProviderForModel(modelId);
        const adapter = getAdapter(cfg?.providerType, cfg?.url);
        if (adapter && adapter !== baseAdapter && typeof adapter.supportsVision === 'function') {
            return !!adapter.supportsVision(modelId);
        }
    } catch (err) { bestEffort('appStudio/aiRuntime:modelSupportsVision', err); /* not attached to a configured provider — fall back to the name */ }
    return visionByModelName(modelId);
}

/**
 * Last-resort name check, mirroring the per-provider supportsVision regexes.
 * @param {string} modelId
 */
function visionByModelName(modelId) {
    if (/claude|anthropic/i.test(modelId)) {
        const { describeClaudeModel } = require('../core/providers/claudeModels');
        return describeClaudeModel(modelId).vision;
    }
    if (/^(mistral|ministral|magistral|codestral|devstral|pixtral)-/i.test(modelId)) {
        const { describeMistralModel } = require('../core/providers/mistralModels');
        return describeMistralModel(modelId).vision;
    }
    return /gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|o4|gemini/i.test(modelId);
}

/**
 * Resolve the OWNER's model for a tier. Returns the concrete model id, the
 * per-tier call options (maxTokens/temperature/reasoning), and whether that
 * model supports vision (so extraction can decide text-vs-image). A tier the
 * owner hasn't configured, or 'auto', falls back to a configured tier — never
 * silently to the global default. Throws { status:400 } when no model exists.
 * `askedTier`/`fellBack` say whether another tier answered; `opts.fromBinding` keeps a formula's tier out of the log.
 * @param {string | undefined} tierName
 * @param {{ fromBinding?: boolean }} [opts]
 */
async function resolveOwnerModel(app, tierName, opts = {}) {
    const { getUserTierMap, getTierConfig, canonicalTierName } = require('../core/llm/modelResolver');
    const userOrgId = app.organizationId || null;
    const userId = app.userId;
    const tiers = await getUserTierMap({ userOrgId, userId }) || {};

    // Tier maps are keyed by BARE names, but a definition may carry the
    // `tier:`-prefixed form or a legacy alias. Looking those up raw always
    // missed and fell through to the fallback below — silently, so an app asking
    // for the smart model got another one and nothing said otherwise.
    let resolved = canonicalTierName(tierName) || 'auto';
    const asked = resolved;
    // 'auto' is a UI sentinel (classify), not a real tier; keep v1 deterministic
    // and free of an extra classifier call by preferring a configured tier.
    if (resolved === 'auto' || !tiers[resolved]?.modelId) {
        // App Studio's tiers are fast, thinking and deep thinking: the fast one first, then the first configured.
        resolved = tiers.fast?.modelId ? 'fast'
            : (Object.keys(tiers).find((k) => tiers[k]?.modelId) || 'fast');
        // Say it out loud. An app asking for a named tier that has no model
        // configured would otherwise land on whatever was left, silently — which is
        // how a step written for a reasoning model got answered by a 0.6B local
        // one, for weeks, with nobody able to tell from the outcome.
        const what = opts.fromBinding ? 'a tier from a formula' : `tier "${asked}"`;
        if (asked !== 'auto' && asked !== resolved) log.warn(`[StudioAppAI] app ${app.id} asked for ${what} — not configured; using "${resolved}" (${tiers[resolved]?.modelId || 'workspace default'})`);
    }

    let modelId = tiers[resolved]?.modelId || null;
    if (!modelId) {
        const globalConfig = await require('../core/aiAgent').getAIConfig().catch((e) => fallback('appStudio/aiRuntime:resolveOwnerModel', e, null));
        modelId = globalConfig?.model || null;
    }
    if (!modelId) { const e = new Error('No AI model is configured for this workspace'); e.status = 400; throw e; }

    const cfg = await getTierConfig(resolved, { userOrgId, userId }) || {};
    return {
        modelId,
        tierName: resolved,
        askedTier: asked, fellBack: asked !== 'auto' && asked !== resolved,
        supportsVision: await modelSupportsVision(modelId),
        supportsNativeDocuments: await modelSupportsNativeDocuments(modelId),
        options: {
            maxTokens: cfg.maxTokens,
            temperature: cfg.temperature,
            reasoningEffort: cfg.reasoningEffort,
            reasoningSummary: cfg.reasoningSummary,
            verbosity: cfg.verbosity,
        },
    };
}

/**
 * Can this model take a native {type:'document'} PDF block?
 *
 * Resolved through the STORED provider type (never a URL guess — the same rule
 * modelCosts follows), because the answer is a property of the API, not the
 * model name: a claude-named model served from an OpenAI-compatible runtime
 * answers an unknown block type with a 400 that fails the whole step.
 * Fail-closed: any resolution error means "no".
 */
async function modelSupportsNativeDocuments(modelId) {
    if (!modelId) return false;
    try {
        const { getProviderForModel } = require('../core/aiAgent');
        const { getAdapter } = require('../core/providers');
        const { NATIVE_PDF_PROVIDER_TYPES } = require('../core/documents/nativePdf');
        const cfg = await getProviderForModel(modelId);
        if (!NATIVE_PDF_PROVIDER_TYPES.has(String(cfg?.providerType || '').toLowerCase())) return false;
        const adapter = getAdapter(cfg?.providerType, cfg?.url);
        return !!(adapter && typeof adapter.supportsDocuments === 'function' && adapter.supportsDocuments(modelId));
    } catch {
        return false;
    }
}

// ── Schema helpers ──────────────────────────────────────────────────────────

function fieldsToObjectSchema(fields) {
    return objectSchema(normalizeSchemaFields(fields));
}

/**
 * Sanitize a declared schema-field list (used by the executor + inspector).
 *
 * The caps are silent by nature and both have bitten. `ai_extract` has NO
 * authorable prompt — the field DESCRIPTIONS are the entire instruction — so a
 * description trimmed at the description limit is an instruction cut off mid-sentence,
 * and the part that gets lost is always the end, which is where the exceptions
 * live. A 1238-character rule once lost its whole "…and if that is empty, read
 * it from the drawing instead" clause this way, and the column it governed came
 * back empty on every row of every order.
 *
 * Trimming is still right — a schema is not a place for an essay — but doing it
 * without a word is not. Same for dropping fields past the 40-field cap.
 * @returns {SchemaField[]}
 */
function normalizeSchemaFields(fields, depth = 0) {
    if (!Array.isArray(fields) || depth > HARD_DEPTH_CAP) return [];
    const seen = new Set();
    const out = [];
    for (const raw of fields) {
        if (!raw || typeof raw !== 'object') continue;
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name) || seen.has(name)) continue;
        seen.add(name);
        const rawDesc = typeof raw.description === 'string' ? raw.description : '';
        if (rawDesc.length > MAX_SCHEMA_FIELD_DESC) {
            log.warn(`[StudioAppAI] schema field "${name}": description cut from ${rawDesc.length} to ${MAX_SCHEMA_FIELD_DESC} characters — the instruction is incomplete. Shorten it in the step.`);
        }
        out.push({
            name,
            type: SCHEMA_FIELD_TYPES.includes(raw.type) ? raw.type : 'string',
            description: rawDesc.slice(0, MAX_SCHEMA_FIELD_DESC),
            required: !!raw.required,
            ...cleanFieldShape(raw, (nested) => normalizeSchemaFields(nested, depth + 1)),
        });
        if (out.length >= MAX_SCHEMA_FIELDS) {
            if (fields.length > MAX_SCHEMA_FIELDS) {
                log.warn(`[StudioAppAI] schema has ${fields.length} fields — only the first ${MAX_SCHEMA_FIELDS} are asked for.`);
            }
            break;
        }
    }
    return out;
}

/**
 * Parse number-ish text whose separators are LOCALE-AMBIGUOUS: "1.234,56" is
 * EU, "1,234.56" is US, and stripping either blindly multiplies the amount by
 * 100-1000x. The decimal separator is decided from the string's shape — with
 * both present the LAST one is decimal; a lone separator is a thousands
 * separator when exactly three digits follow it ("1.234" → 1234) or when it
 * repeats, and the decimal separator otherwise ("1,5" → 1.5).
 */
function parseNumberish(value) {
    const raw = String(value).trim();
    if (!raw) return NaN;
    // Exponent notation carries no separator ambiguity.
    if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(raw)) return parseFloat(raw);

    const sign = raw.startsWith('-') ? '-' : '';
    const digits = raw.replace(/[^0-9.,]/g, '');
    if (!digits) return NaN;

    const lastDot = digits.lastIndexOf('.');
    const lastComma = digits.lastIndexOf(',');
    /** @type {string | null} */
    let decimalSep = null;
    if (lastDot >= 0 && lastComma >= 0) {
        decimalSep = lastDot > lastComma ? '.' : ',';
    } else if (lastDot >= 0 || lastComma >= 0) {
        const sep = lastDot >= 0 ? '.' : ',';
        const trailing = digits.length - Math.max(lastDot, lastComma) - 1;
        const repeats = digits.split(sep).length > 2;
        if (trailing !== 3 && !repeats) decimalSep = sep;
    }

    const normalized = decimalSep === null
        ? digits.replace(/[.,]/g, '')
        : digits.split(decimalSep === '.' ? ',' : '.').join('').replace(decimalSep, '.');
    return parseFloat(sign + normalized);
}

/** Lenient coercion of one untrusted model value to a declared field type. */
function coerceValue(type, value) {
    if (value === undefined || value === null) return null;
    switch (type) {
        case 'number': {
            const n = typeof value === 'number' ? value : parseNumberish(value);
            return Number.isFinite(n) ? n : null;
        }
        case 'boolean':
            if (typeof value === 'boolean') return value;
            return /^(true|yes|1)$/i.test(String(value).trim()) ? true : /^(false|no|0)$/i.test(String(value).trim()) ? false : null;
        case 'array':
            return Array.isArray(value) ? value : (value === '' ? [] : [value]);
        case 'object':
            return (value && typeof value === 'object' && !Array.isArray(value)) ? value : null;
        case 'date':
        case 'string':
        default:
            return typeof value === 'string' ? value : (typeof value === 'object' ? JSON.stringify(value) : String(value));
    }
}

function coerceField(field, value) {
    const result = coerceValue(field.type, value);
    if (result === null) return null;
    if (field.type === 'array' && field.items) {
        const shape = field.items.type === 'object' ? { fields: [], ...field.items } : field.items;
        return result.map((item) => coerceField(shape, item));
    }
    return field.type === 'object' && field.fields ? coerceRowToFields(result, field.fields) : result;
}

/** Coerce an untrusted object against declared fields, dropping unknown keys. */
function coerceRowToFields(row, fields) {
    const out = {};
    if (!row || typeof row !== 'object') return out;
    for (const f of fields) out[f.name] = coerceField(f, row[f.name]);
    return out;
}

// ── Message building ─────────────────────────────────────────────────────────

/**
 * The messages of one call: system, user, and a repair round's assistant + user messages
 * (`followUp`, actionExecutor/aiChecks.mts) when there is one.
 * @param {Array<{ role: string, content: unknown }> | null} [followUp]
 */
function buildMessages(system, user, followUp) {
    const messages = [];
    if (system && String(system).trim()) {
        messages.push({ role: 'system', content: String(system).slice(0, MAX_SYSTEM_CHARS) });
    }
    messages.push({ role: 'user', content: user });
    if (Array.isArray(followUp)) messages.push(...followUp);
    return messages;
}

// ── Model calls (model pre-resolved via resolveOwnerModel) ───────────────────

/**
 * A hard ceiling on one App Studio model call.
 *
 * `ai_extract` can now be pointed at 8 documents of 60k characters, inside a
 * loop, in two clicks. Without this nothing can end that request: it holds an
 * Express handler, a DB connection and the viewer's spinner for as long as the
 * provider feels like taking.
 *
 * This is real cancellation, not a race that abandons a promise — the provider
 * adapters turn `timeoutMs` into an AbortController on the underlying fetch.
 * Caveat worth knowing: only the OpenAI-compatible base adapter and Mistral
 * honour it today; on an adapter that ignores it the call still runs long, so
 * the client-side deadline below is the backstop rather than decoration.
 */
const STUDIO_APP_AI_TIMEOUT_MS = aiCallTimeoutMs(); // one knob with the guard below (read per call; 0 sends none)

function withTimeout(options, extra) {
    return { ...(options || {}), ...(extra || {}), ...(aiCallTimeoutMs() > 0 ? { timeoutMs: aiCallTimeoutMs() } : {}) };
}

/** One model call under the per-call deadline (aiCallGuard.mts): `run(extra)` gets `{ signal }` to pass on, aborted at the deadline. */
const guarded = (kind, model, run) => guardedAiCall((signal) => run(signal ? { signal } : {}), { kind, model: model.modelId });

/**
 * Forced structured output. `parameters` is a JSON Schema (build it with
 * fieldsToObjectSchema). Returns the parsed object; throws { status:422 } when
 * the model declined or emitted unparseable arguments. `structured` is
 * UNTRUSTED — callers coerce it against their declared shape.
 */
async function runStructured(app, model, { system, user, parameters, toolName = 'record_output', toolDescription = 'Return the requested structured data.', followUp = null }) {
    const toolDef = { type: 'function', function: { name: toolName, description: toolDescription, parameters } };
    const t0 = Date.now();
    const res = await guarded('structured', model, (x) => llmClient.chatForcedTool(model.modelId, buildMessages(system, user, followUp), toolDef, withTimeout(model.options, x)));
    logUsage(app, model, res?.usage, t0, 'studio_app_ai');
    if (!res || res.structured == null || typeof res.structured !== 'object') {
        const e = new Error('The AI did not return usable structured data. Try a more capable model tier or a simpler schema.');
        e.status = 422;
        e.code = 'ai_no_output'; // the next attempt can succeed: a step retry may try again
        throw e;
    }
    return { structured: res.structured, usage: res.usage };
}

/** Free-form text generation. */
async function runText(app, model, { system, user, followUp = null }) {
    const t0 = Date.now();
    const res = await guarded('text', model, (x) => llmClient.chat(model.modelId, buildMessages(system, user, followUp), withTimeout(model.options, x)));
    logUsage(app, model, res?.usage, t0, 'studio_app_ai');
    return { text: typeof res?.content === 'string' ? res.content : '', usage: res?.usage };
}

// ── Bounded tool loops ────────────────────────────────────────────────────────
//
// App Studio AI stays deliberately non-agentic — EXCEPT for tools the caller
// closes over itself. There is no dispatcher, no catalog, no identity question:
// `tools` is [{ def, execute }] where `execute` is already bound to whatever
// the step pre-authorized (e.g. query_genome_dataset over the owner-scoped
// manifests it resolved). The model can only ever call what the step handed it.
// Rounds are capped low: the loop exists so a model can pull a few dataset
// slices before answering, not to browse.

const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_RESULT_CHARS = 8_000;

/**
 * The defs, the executor and `concurrentTools`: a tool that says `readOnly: true` (lookup_table)
 * runs together with the other read-only calls of its round (core/llm/toolCallBatch.mts).
 */
function toolTables(tools) {
    const defs = tools.map((t) => t.def);
    const readOnly = new Set(tools.filter((t) => t.readOnly === true).map((t) => t.def?.function?.name));
    const concurrentTools = (name) => readOnly.has(name);
    const byName = new Map(tools.map((t) => [t.def?.function?.name, t.execute]));
    const executeTool = async (name, args) => {
        const fn = byName.get(name);
        if (!fn) return `Error: unknown tool ${name}`;
        try {
            const out = await fn(args || {});
            const s = typeof out === 'string' ? out : JSON.stringify(out);
            return s.length > MAX_TOOL_RESULT_CHARS ? `${s.slice(0, MAX_TOOL_RESULT_CHARS)}…[truncated]` : s;
        } catch (e) {
            return `Error: ${/** @type {Error} */ (e)?.message || 'tool failed'}`;
        }
    };
    return { defs, executeTool, concurrentTools };
}

/** runText + closed-over tools. Falls back to runText when tools is empty. */
async function runTextWithTools(app, model, { system, user, tools, followUp = null }) {
    if (!Array.isArray(tools) || tools.length === 0) return runText(app, model, { system, user, ...(followUp ? { followUp } : {}) });
    const { defs, executeTool, concurrentTools } = toolTables(tools);
    const t0 = Date.now();
    const res = await guarded('text+tools', model, (x) => observedLoopClient(llmClient).runToolLoop(
        model.modelId, buildMessages(system, user), defs, { ...withTimeout(model.options, x), concurrentTools }, executeTool, MAX_TOOL_ROUNDS,
    ));
    logUsage(app, model, res?.usage, t0, 'studio_app_ai');
    return { text: typeof res?.content === 'string' ? res.content : '', usage: res?.usage, toolCallRounds: res?.toolCallRounds || 0 };
}

/**
 * runStructured + closed-over tools: the model may pull slices first; the
 * synthesis call is FORCED onto the structured tool (llmClient.runToolLoop's
 * finalTool path — same provider-aware forcing chatForcedTool uses).
 */
async function runStructuredWithTools(app, model, { system, user, parameters, tools, toolName = 'record_output', toolDescription = 'Return the requested structured data.', followUp = null }) {
    if (!Array.isArray(tools) || tools.length === 0) return runStructured(app, model, { system, user, parameters, toolName, toolDescription, ...(followUp ? { followUp } : {}) });
    const finalTool = { type: 'function', function: { name: toolName, description: toolDescription, parameters } };
    const { defs, executeTool, concurrentTools } = toolTables(tools);
    const t0 = Date.now();
    const res = await guarded('structured+tools', model, (x) => observedLoopClient(llmClient).runToolLoop(
        model.modelId, buildMessages(system, user), defs,
        { ...withTimeout(model.options, x), finalTool, concurrentTools }, executeTool, MAX_TOOL_ROUNDS,
    ));
    logUsage(app, model, res?.usage, t0, 'studio_app_ai');
    if (!res || res.structured == null || typeof res.structured !== 'object') {
        const e = new Error('The AI did not return usable structured data. Try a more capable model tier or a simpler schema.');
        e.status = 422;
        e.code = 'ai_no_output'; // the next attempt can succeed: a step retry may try again
        throw e;
    }
    return { structured: res.structured, usage: res.usage, toolCallRounds: res.toolCallRounds || 0 };
}

/**
 * Streaming chat. `messages` is the conversation array; `system` is prepended.
 * `onEvent(type, data)` forwards the normalized llmClient stream events. Usage
 * is logged when the final usage arrives.
 */
async function streamChat(app, model, { system, messages }, onEvent) {
    /** @type {{ role: string; content: string; }[]} */
    const full = [];
    if (system && String(system).trim()) full.push({ role: 'system', content: String(system).slice(0, MAX_SYSTEM_CHARS) });
    for (const m of (Array.isArray(messages) ? messages : [])) full.push(m);
    const t0 = Date.now();
    let lastUsage = null;
    await llmClient.stream(model.modelId, full, model.options || {}, (type, data) => {
        // Adapters put the (normalised) usage FLAT on the 'done' payload; a
        // nested `usage` is read too. Reading only `data.usage` logged every
        // streamed app chat with zero tokens.
        if (type === 'done' && data) lastUsage = data.usage || data;
        onEvent(type, data);
    });
    logUsage(app, model, lastUsage, t0, 'studio_app_chat');
}

// ── Knowledge-base grounding (RAG) ───────────────────────────────────────────

/**
 * Ground an AI step against knowledge bases, and return a context block for
 * the system prompt.
 *
 * ── THE VIEWER DECIDES, NOT THE OWNER ───────────────────────────────
 * Searching as `app.userId` on the reasoning that a viewer "can never reach a
 * KB the owner can't" is true, and the wrong bound: it means
 * a viewer reaches every base the owner CAN, including the owner's personal
 * drafts and bases shared with a group the viewer is not in. An app published
 * to the whole organisation would answer out of its author's private
 * material.
 *
 * So the ids are filtered against the VIEWER first, and only what survives is
 * searched. The search still runs as the owner — that is what makes the
 * documents readable at all — but the LIST is the viewer's.
 *
 * A viewer with no id is the public role: it gets nothing. An app open to the
 * internet grounding on somebody's private notes is the case this exists to
 * prevent, and "no identity" cannot be resolved into a permission.
 */
async function groundWithKB(app, /** @type {{knowledgeBaseIds?: any, query?: any, topK?: number, viewer?: any, log?: import('../core/kb/queryLog/hook.mts').LogOption | null}} */ { knowledgeBaseIds, query, topK = 6, viewer = null, log: queryLog = null } = {}) {
    const requested = Array.isArray(knowledgeBaseIds)
        ? knowledgeBaseIds.filter((x) => typeof x === 'string' && x).slice(0, MAX_KB_IDS)
        : [];
    const q = (typeof query === 'string' ? query : '').trim().slice(0, MAX_KB_QUERY_CHARS);
    if (!requested.length || !q) return { context: '', chunks: [] };

    const viewerId = viewer?.id || null;
    /** @type {string[]} */
    let kbIds = [];
    if (viewerId) {
        const { filterKbIdsForUser } = require('../core/kb/kbVisibility');
        const { askerContext } = require('../core/kb/askerContext');
        kbIds = await filterKbIdsForUser(requested, {
            userId: viewerId, ...(await askerContext(viewerId)),
            context: 'app_ai_block', agentId: app?.id || null,
        });
    } else {
        log.warn('[AppAI] grounding skipped: no viewer identity', JSON.stringify({ appId: app?.id || null, requested: requested.length }));
    }
    if (!kbIds.length) return { context: '', chunks: [] };

    const { quickKBSearch } = require('../core/agentRuntime/knowledgeSearch');
    // KB query log: the person asking is the viewer; the handle rides on `chunks` (`._queryLog`).
    const logOption = queryLog ? { ...queryLog, userId: viewerId, orgId: queryLog.orgId ?? app?.organizationId ?? null } : null;
    const chunks = await quickKBSearch(app.userId, kbIds, q, { topK, log: logOption }).catch((e) => fallback('appStudio/aiRuntime:groundWithKB', e, []));
    if (!chunks || !chunks.length) return { context: '', chunks: chunks || [] };

    const context = chunks
        .map((c, i) => `[[${i + 1}]] ${c.title || 'KB'}\n${c.content || ''}`)
        .join('\n\n');
    return { context, chunks };
}

// ── Document extraction (owner attachment ledger → text/vision blocks) ────────

/**
 * @param {Readable} stream
 */
function streamToBuffer(stream) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', reject);
    });
}

/**
 * Load one owner attachment (owner-scoped; must be scanned & not quarantined —
 * the same guard app_trigger file inputs use) and return the extractor's
 * { name, type, content(base64) } shape.
 *
 * `viewer` is not optional in spirit: an ai_extract `source` resolves from
 * CLIENT-supplied values, so without the per-viewer read check any signed-in
 * user could name any fileId in the app and have the model read it out.
 */
async function loadAttachment(app, descriptor, { viewer = null, model = null } = {}) {
    const studioAppDataStore = require('../stores/studioAppDataStore');
    const fileId = descriptor && (descriptor.fileId ?? descriptor.id);
    const att = await studioAppDataStore.getAttachment(fileId, app.id, app.userId);
    if (!att) { const e = new Error('references a file that was not uploaded to this app'); e.status = 400; throw e; }
    if (!att.scanned || att.quarantined) { const e = new Error('references a file that has not passed the malware scan'); e.status = 400; throw e; }

    if (viewer && viewer.id && viewer.id !== app.userId) {
        const { viewerMayReadAttachment } = require('./attachmentAccess');
        const allowed = await viewerMayReadAttachment(app, att, { ...viewer, model });
        if (!allowed) { const e = new Error('references a file you do not have access to'); e.status = 403; throw e; }
    }

    const storageStore = require('../stores/storageStore');
    const key = storageStore.buildStudioAppAttachmentKey(app.userId, app.id, att.sha256);
    const { stream } = await storageStore.streamFile(key);
    const buf = await streamToBuffer(stream);
    const name = (typeof descriptor.name === 'string' && descriptor.name.trim())
        ? descriptor.name.trim().slice(0, 200) : `attachment_${att.sha256.slice(0, 8)}`;
    // The BYTES decide a generic or wrong declared type (an Outlook PDF arrives as octet-stream).
    const type = require('./attachmentSniff.mts').sniffMime(buf, { name, mime: att.mimeType });
    return { name, type, content: buf.toString('base64') };
}

function isPdfAttachment(att) {
    return (att.type && String(att.type).toLowerCase().includes('pdf')) || /\.pdf$/i.test(att.name || '');
}

/**
 * Turn studio_attachment descriptors into OpenAI-style content blocks for the
 * user message: extracted text blocks, image blocks when the model supports
 * vision and rendering was chosen (or forced by documentMode:'images'), and —
 * when the provider takes them — native {type:'document'} PDF blocks so the
 * model sees the rendered page AND its text layer. The blocks travel together
 * with the extracted text on purpose: a CID-font PDF defeats the API's own
 * parser too, and the extracted text is the guaranteed-readable channel
 * (directChat learned this first; same rule here).
 *
 * Aggregate budgets are enforced ACROSS the batch; documents past a budget are
 * represented by ONE explicit note block, never a silent drop. A file that
 * cannot be read is skipped with a note when `report` is lenient (aiDocumentRead.mts);
 * the default report is strict and rethrows.
 *
 * `textWasRedacted`: nothing sets it yet (no inbound DLP), but once text is
 * redacted the raw-PDF block must drop (directChat's `_wasTokenised` rule).
 */
async function extractDocuments(app, descriptors, {
    modelSupportsVision: vision = false,
    nativeDocuments = false,
    documentMode = 'auto',
    textWasRedacted = false,
    viewer = null,
    model = null,
    report = newReport(true),
} = {}) {
    const { extractAttachment, formatTextHeader, formatImagesHeader, formatFailureNote } = require('../core/documents/attachmentExtractor');
    const all = (Array.isArray(descriptors) ? descriptors : []).filter(Boolean);
    const list = all.slice(0, MAX_DOCS);
    const mode = ['auto', 'text', 'images'].includes(documentMode) ? documentMode : 'auto';

    // `images` is a requirement (the answer is IN the picture): a model that
    // cannot see must fail loudly, not degrade to the text layer. `auto` degrades.
    if (mode === 'images' && !vision) {
        const e = new Error('This step needs to LOOK at the pages, but the configured model cannot read images. Point the step at a tier whose model supports vision, or set documentMode to "auto".');
        e.status = 400;
        e.code = 'vision_required';
        throw e;
    }

    const blocks = [];
    let totalChars = 0;
    let totalBytes = 0;
    let totalImages = 0;
    const skipped = [];

    for (const descriptor of list) {
        const receipt = receiptFor(report, descriptor);
        const prefix = receipt ? `[${receipt.sourceId}] ` : '';
        // Budget check BEFORE the load: past it a document contributes only its name.
        if (totalChars >= MAX_TOTAL_DOC_CHARS || totalImages >= MAX_TOTAL_DOC_IMAGES) {
            omitDocument(receipt, totalChars >= MAX_TOTAL_DOC_CHARS ? 'total_text_limit' : 'total_image_limit');
            skipped.push(typeof descriptor.name === 'string' ? descriptor.name : 'document');
            continue;
        }
        // One unreadable file is a note in `report`, not the end of the batch.
        const read = await readDocument(descriptor, {
            report,
            load: () => loadAttachment(app, descriptor, { viewer, model }),
            extract: (a) => extractAttachment(a, { modelSupportsVision: vision, documentMode: mode, maxImages: MAX_TOTAL_DOC_IMAGES - totalImages }),
        });
        if (!read) { omitDocument(receipt, 'file_unavailable', true); continue; }
        const { att, result } = read;
        const before = { chars: totalChars, images: totalImages, bytes: totalBytes };
        let nativeOmitted = false;

        if (result.kind === 'text') {
            const text = (result.text || '').slice(0, Math.min(MAX_DOC_CHARS, MAX_TOTAL_DOC_CHARS - totalChars));
            totalChars += text.length;
            blocks.push({ type: 'text', text: `${prefix}${formatTextHeader(att, result)}\n${text}` });
            // The native PDF block rides ALONGSIDE the text, within the raw-byte budget.
            if (nativeDocuments && !textWasRedacted && mode !== 'text' && isPdfAttachment(att)) {
                const raw = Buffer.byteLength(att.content, 'base64');
                if (totalBytes + raw <= MAX_TOTAL_DOC_BYTES) {
                    totalBytes += raw;
                    blocks.push({
                        type: 'document',
                        source: { type: 'base64', media_type: 'application/pdf', data: att.content },
                    });
                } else nativeOmitted = true;
            }
        } else if (result.kind === 'images' && Array.isArray(result.images)) {
            blocks.push({ type: 'text', text: prefix + formatImagesHeader(att, result) });
            // Forced rendering can also carry the title-block text — inline it
            // when present, it is the cheapest half of the drawing.
            if (typeof result.text === 'string' && result.text) {
                const text = result.text.slice(0, Math.min(MAX_DOC_CHARS, Math.max(0, MAX_TOTAL_DOC_CHARS - totalChars)));
                totalChars += text.length;
                if (text) blocks.push({ type: 'text', text });
            }
            for (const img of result.images) {
                if (totalImages >= MAX_TOTAL_DOC_IMAGES) break;
                totalImages += 1;
                blocks.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}` } });
            }
        } else {
            blocks.push({ type: 'text', text: prefix + formatFailureNote(att, result) });
        }
        recordDocument(receipt, result, {
            chars: totalChars - before.chars, images: totalImages - before.images, nativeBytes: totalBytes - before.bytes, nativeOmitted,
        });
    }

    appendSkipped(blocks, report, all, skipped);
    return blocks;
}

function appendSkipped(blocks, report, all, skipped) {
    for (const descriptor of all.slice(MAX_DOCS)) {
        omitDocument(receiptFor(report, descriptor), 'file_count_limit');
        skipped.push(typeof descriptor.name === 'string' ? descriptor.name : 'document');
    }
    if (skipped.length) {
        blocks.push({
            type: 'text',
            text: `[${skipped.length} of ${all.length} documents were not included — the request would have been too large: ${skipped.slice(0, 10).join(', ')}${skipped.length > 10 ? ', …' : ''}. Re-run with fewer files, or split the request.]`,
        });
    }
}

module.exports = {
    resolveOwnerModel,
    runStructured,
    runText,
    runTextWithTools,
    runStructuredWithTools,
    streamChat,
    groundWithKB,
    extractDocuments,
    // The guarded read of one app file (owner ledger, scan flag, viewer access).
    loadAttachment,
    // schema + coercion helpers (shared with the executor)
    fieldsToObjectSchema,
    normalizeSchemaFields,
    coerceValue,
    coerceRowToFields,
    modelSupportsVision,
    modelSupportsNativeDocuments,
    // caps (exported for the executor + tests)
    SCHEMA_FIELD_TYPES,
    MAX_KB_IDS,
    MAX_DOCS,
    MAX_DOC_CHARS,
    MAX_TOTAL_DOC_CHARS,
    MAX_TOTAL_DOC_BYTES,
    MAX_TOTAL_DOC_IMAGES,
    MAX_SCHEMA_FIELDS,
    MAX_EXTRACT_ROWS,
    STUDIO_APP_AI_TIMEOUT_MS,
    // test-only internals
    _loadAttachment: loadAttachment,
    _usageEntry: usageEntry,
};

/** @typedef {import('stream').Readable} Readable */

/** @typedef {{ id: string, userId: string, organizationId?: string | null, name?: string }} AppRef */

/** @typedef {import('./aiFieldShape.mts').SchemaField} SchemaField */

/** @typedef {string | object[]} UserContent  plain text, or content blocks */

/** @typedef {{ name: string, type: string, content: string }} LoadedAttachment */

/** @typedef {Awaited<ReturnType<typeof resolveOwnerModel>>} OwnerModel */
