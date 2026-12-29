/**
 * Browser Agent Driver — an LLM drives Playwright step-by-step to answer a
 * chat task by reading/interacting with live web pages (browse_web).
 *
 * A provider-agnostic tool-use loop over the unified adapter layer emits pw_*
 * tool calls (services/browserAgentTools.js) against a live Chromium page:
 *   • Cross-origin navigation is ALLOWED (research follows links across sites);
 *     private/loopback/link-local hosts are still blocked (SSRF), and an
 *     optional allowlist confines navigation (core/browser/pageGuard.js).
 *   • The model finds its way with the page's accessibility tree (element refs),
 *     and, when it can see images, with screenshots it asks for (pw_screenshot).
 *     Only the newest screenshot stays in its context.
 *   • Cookie banners are closed after every navigation (refused where possible).
 *   • Streams frames/actions through INJECTED callbacks (the chat SSE `send`);
 *     nothing is persisted — there is no run row.
 *   • Returns the answer text: what the model saved with pw_extract, its pw_done
 *     summary, or — when it saved nothing — the text it last read; plus the
 *     screenshots it kept for the person (browserFetchTools shows them in chat).
 *
 * Frames are captured AFTER each action settles (never mid-navigation, which
 * blanks/throws in Chromium) — this is what makes the live preview usable.
 */
// @typecheck
const fs = require('fs');
const path = require('path');

const { resolveModelForTier } = require('../core/llm/modelResolver');
const { isGreenptSelection } = require('../core/providers/greenptModels.mts');
const { bestEffort, ignoreGone } = require('../utils/bestEffort');
const { envInt } = require('../utils/envNumber.mts');
const { normalizeAllowedHosts, hostAllowed, screenContextRequests, keepInOneTab } = require('../core/browser/pageGuard');
const { TOOLS, UNIFIED_TOOLS, executeBrowserTool, PDF_RESULT_CHARS } = require('./browserAgentTools');

/**
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').BrowserContext} BrowserContext
 * @typedef {{ type: string, text?: string, image_url?: { url: string } }} ContentPart
 * @typedef {{ id?: string, name?: string, input?: unknown, arguments?: unknown, function?: { name?: string, arguments?: unknown, input?: unknown } }} ToolCall
 * @typedef {{ role: string, content: string | ContentPart[], tool_calls?: ToolCall[], tool_call_id?: string }} ChatMessage
 * @typedef {{ content?: string, toolCalls?: ToolCall[] }} ChatResponse
 * @typedef {{ chat: (apiKey: string | undefined, url: string | undefined, modelId: string, messages: ChatMessage[], opts: Record<string, unknown>) => Promise<ChatResponse>,
 *   supportsVision?: (modelId: string) => boolean }} ChatAdapter
 * @typedef {{ modelId: string, provider: { apiKey?: string, url?: string }, adapter: ChatAdapter, canSee: boolean }} BrowseModel
 * @typedef {BrowseModel & { onAction: ((a: { tool: string, summary: string, step: number }) => void) | null,
 *   isCancelled: (() => boolean) | null, summary: string | null, visitedUrls: string[], messages: ChatMessage[],
 *   state: import('./browserAgentTools').BrowserState, stepCap: number, deadline: number,
 *   page: Page | null, ctx: BrowserContext | null, emitFrame: () => Promise<void> }} BrowseRun
 */

const PROMPT_PATH = path.join(__dirname, '..', 'prompts', 'browse-web-prompt.md');
const DEFAULT_MAX_STEPS = envInt('BROWSER_AGENT_MAX_STEPS', 12, { min: 1 });
const MAX_STEPS_CEILING = envInt('BROWSER_AGENT_MAX_STEPS_CEILING', 20, { min: 1 });
const WALL_CLOCK_MS = envInt('BROWSER_AGENT_TIMEOUT_MS', 120000, { min: 1000 });
const MIN_FRAME_INTERVAL_MS = envInt('BROWSER_AGENT_MIN_FRAME_INTERVAL_MS', 180, { min: 0 });
const STEP_TIMEOUT_MS = envInt('BROWSER_AGENT_STEP_TIMEOUT_MS', 15000, { min: 1000 });
const NAV_TIMEOUT_MS = envInt('BROWSER_AGENT_NAV_TIMEOUT_MS', 25000, { min: 1000 });
const MAX_PDF_BYTES = envInt('BROWSER_AGENT_MAX_PDF_BYTES', 25 * 1024 * 1024, { min: 1 });
const PDF_FETCH_TIMEOUT_MS = envInt('BROWSER_AGENT_PDF_FETCH_TIMEOUT_MS', 20000, { min: 1000 });
const MAX_ANSWER_CHARS = 60000;
const TOOL_RESULT_CHARS = 14000;
const FALLBACK_MODEL = 'claude-sonnet-4-6';
const NO_PROVIDER = 'no_provider_for_model: browse_web needs a configured model provider (Admin → AI configuration → Providers).';

function _loadPrompt() {
    try { return fs.readFileSync(PROMPT_PATH, 'utf-8'); }
    catch (_) { return ''; }
}

// Securely fetch + text-extract a PDF. Uses ssrfGuard.safeFetch — the same
// DNS-rebinding-safe connector used for every user-supplied URL: it refuses
// private/loopback/link-local targets on the initial request AND on every
// redirect hop, and only allows http(s). Size-capped so a hostile server can't
// exhaust memory. Extraction is pdfjs (server/core/pdfExtractor) — no browser
// download, no file ever written to disk.
/** @param {string} url */
async function _readPdfSecurely(url) {
    const { safeFetch } = require('../utils/ssrfGuard');
    const { extractTextFromPDF } = require('../core/documents/pdfExtractor');

    const resp = await safeFetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BeeFlow/1.0)', 'Accept': 'application/pdf,*/*' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const declared = parseInt(resp.headers.get('content-length') || '0', 10);
    if (declared && declared > MAX_PDF_BYTES) {
        throw new Error(`PDF is too large (${Math.round(declared / 1e6)}MB > ${Math.round(MAX_PDF_BYTES / 1e6)}MB limit)`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > MAX_PDF_BYTES) {
        throw new Error(`PDF is too large (${Math.round(buf.length / 1e6)}MB > ${Math.round(MAX_PDF_BYTES / 1e6)}MB limit)`);
    }
    if (buf.length < 5 || buf.slice(0, 5).toString('latin1') !== '%PDF-') {
        throw new Error('The URL did not return a PDF file');
    }
    const text = await extractTextFromPDF(buf, url);
    return { text: (text || '').trim(), bytes: buf.length };
}

/**
 * A fresh tool state for one browse.
 * @param {{ allowedHosts?: string[] | null, canSee?: boolean, extracted?: string[] }} [over]
 * @returns {import('./browserAgentTools').BrowserState}
 */
function _newState(over = {}) {
    return {
        extracted: over.extracted || [],
        allowedHosts: over.allowedHosts || null,
        canSee: over.canSee === true,
        lastText: null,
        shotsForModel: [],
        keptShots: [],
        stepTimeoutMs: STEP_TIMEOUT_MS,
        navTimeoutMs: NAV_TIMEOUT_MS,
        readPdf: _readPdfSecurely,
    };
}

/**
 * One pw_* tool call (kept for callers and tests that drive a single tool).
 * @param {Page} page @param {string} name @param {Record<string, unknown>} input
 * @param {{ extracted?: string[], allowedHosts?: string[] | null, state?: import('./browserAgentTools').BrowserState }} [opts]
 */
async function _executeTool(page, name, input, opts = {}) {
    const state = opts.state || _newState({ allowedHosts: opts.allowedHosts || null, extracted: opts.extracted });
    return executeBrowserTool(page, name, input || {}, state);
}

// ── Live-frame emitter — screenshots a SETTLED page, throttled ───────────────
/**
 * Each frame goes out with the address of the page it shows, so the live preview's address bar follows the browser.
 * @param {Page} page @param {((b64: string, url: string) => void) | null} onFrame
 */
function _makeFrameEmitter(page, onFrame) {
    let lastSent = 0;
    return async function emitFrame() {
        if (typeof onFrame !== 'function') return;
        const now = Date.now();
        if (now - lastSent < MIN_FRAME_INTERVAL_MS) return;
        lastSent = now;
        try {
            const buf = await page.screenshot({ type: 'jpeg', quality: 55, fullPage: false, timeout: 5000 });
            onFrame(buf.toString('base64'), page.url());
        } catch (err) { bestEffort('services/browserAgentDriver:_makeFrameEmitter', err); /* page may have navigated — drop the frame */ }
    };
}

/** How each argument of a pw_* call reads in the live action line. */
const ACTION_PARTS = /** @type {[string, (v: unknown, input: Record<string, any>) => string][]} */ ([
    ['url', (v) => String(v)],
    ['ref', (v) => `[${v}]`],
    ['role', (v, input) => `${v}${input.name ? ` "${input.name}"` : ''}`],
    ['name', (v, input) => (input.role ? '' : `"${v}"`)],
    ['selector', (v) => String(v)],
    ['key', (v) => String(v)],
    ['option', (v) => `"${String(v).slice(0, 40)}"`],
    ['find', (v) => `find "${String(v).slice(0, 40)}"`],
    ['text', (v) => `"${String(v).slice(0, 40)}"`],
    ['summary', (v) => String(v).slice(0, 80)],
]);

/** @param {string} name @param {Record<string, any>} input */
function _summarizeAction(name, input) {
    const given = input || {};
    const parts = ACTION_PARTS.filter(([key]) => given[key]).map(([key, show]) => show(given[key], given)).filter(Boolean);
    return `${name}${parts.length ? ' · ' + parts.join(' ') : ''}`.slice(0, 160);
}

/**
 * The model, provider and adapter the inner loop runs on, or the reason there is none.
 * @param {{ orgId: string | null, userId: string | null }} who
 * @returns {Promise<{ error: string } | BrowseModel>}
 */
async function _resolveModel({ orgId, userId }) {
    const { getAdapter } = require('../core/providers');
    const { getProviderForModel } = require('../core/aiAgent');
    const resolved = await resolveModelForTier('tier:thinking', { userOrgId: orgId, userId });
    let modelId = resolved || FALLBACK_MODEL;
    let provider = null;
    try {
        provider = await getProviderForModel(modelId);
    } catch (_) {
        // Never send a task or its page content outside the selected EU host.
        if (isGreenptSelection(modelId)) return { error: NO_PROVIDER };
        modelId = FALLBACK_MODEL;
        try { provider = await getProviderForModel(modelId); }
        catch (_2) { return { error: NO_PROVIDER }; }
    }
    if (!provider || (!provider.apiKey && !provider.serviceAccountKey)) {
        return { error: 'provider_api_key_not_configured: browse_web requires a model provider with credentials.' };
    }
    const adapter = getAdapter(provider.providerType, provider.url);
    const canSee = typeof adapter?.supportsVision === 'function' ? !!adapter.supportsVision(modelId) : false;
    return { modelId, provider, adapter: /** @type {ChatAdapter} */ (/** @type {unknown} */ (adapter)), canSee };
}

/**
 * A context on the shared browser under the page rules, and its page.
 * @param {string[] | null} hosts
 */
async function _openSession(hosts) {
    const browserProvider = require('./browserProvider');
    const ctx = await browserProvider.newSharedContext({ viewport: { width: 1280, height: 800 } });
    try {
        await screenContextRequests(ctx, { allowedHosts: hosts });
        await keepInOneTab(ctx);
        const page = await ctx.newPage();
        page.setDefaultTimeout(STEP_TIMEOUT_MS);
        return { ctx, page };
    } catch (err) {
        try { await ctx.close(); } catch (closeErr) { ignoreGone('services/browserAgentDriver:openSession', closeErr); }
        throw err;
    }
}

/**
 * Open the start URL before the first model call, so the model starts on the
 * page (with its preview) instead of spending a turn on the obvious first move.
 * @returns {Promise<string>} the note for the first user message
 */
async function _seed(run, startUrl) {
    if (!startUrl) return 'No starting URL was given — begin with pw_navigate to a relevant page.';
    const res = await executeBrowserTool(run.page, 'pw_navigate', { url: startUrl }, run.state);
    if (run.onAction) run.onAction({ tool: 'pw_navigate', summary: _summarizeAction('pw_navigate', { url: startUrl }), step: 0 });
    if (res.ok && res.kind === 'pdf') {
        run.visitedUrls.push(startUrl);
        return `The user provided a PDF at ${startUrl}. Its extracted text${res.truncated ? ` (first ${PDF_RESULT_CHARS} of ${res.totalChars} chars)` : ''} follows — read it, pw_extract the relevant parts, then pw_done:\n\n${res.text}`;
    }
    if (res.ok) {
        run.visitedUrls.push(run.page.url());
        await run.emitFrame();
        return `The browser is already open at ${run.page.url()}. pw_navigate answered:\n${JSON.stringify(res).slice(0, 4000)}`;
    }
    return `Tried to open ${startUrl} but it failed: ${res.error}. Navigate somewhere else or report the problem.`;
}

/**
 * Screenshots the model asked for go in one user message after the tool
 * results; earlier screenshots leave the context (a line says so), so a long
 * browse does not carry every picture along.
 * @param {ChatMessage[]} messages @param {import('./browserAgentTools').BrowserState} state
 */
function _attachScreenshots(messages, state) {
    if (!state.shotsForModel.length) return;
    for (const m of messages) {
        if (m.role !== 'user' || !Array.isArray(m.content)) continue;
        m.content = m.content.map((/** @type {ContentPart} */ part) => (part?.type === 'image_url' ? { type: 'text', text: '[an earlier screenshot, removed]' } : part));
    }
    const images = state.shotsForModel.splice(0).map((buf) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } }));
    messages.push({ role: 'user', content: [{ type: 'text', text: 'The screenshot you asked for (pw_screenshot), of the page as it is now:' }, ...images] });
}

/** @param {ToolCall} tc */
function _parseCall(tc) {
    const fn = tc.function || tc;
    /** @type {unknown} */
    let input = {};
    try { input = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : (fn.arguments || fn.input || {}); }
    catch (_) { input = {}; }
    /** @type {Record<string, unknown>} */
    const args = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
    return { name: String(fn.name || ''), input: args };
}

/**
 * One tool call, run and answered as the tool message the model reads.
 * Records the pages it opened and the closing summary on `run`.
 * @param {BrowseRun} run @param {ToolCall} tc @param {number} step
 * @returns {Promise<{ message: { role: 'tool', tool_call_id: string, content: string }, done: boolean }>}
 */
async function _runOneCall(run, tc, step) {
    const { name, input } = _parseCall(tc);
    if (run.onAction) run.onAction({ tool: name, summary: _summarizeAction(name, input), step });
    let result;
    try { result = await executeBrowserTool(run.page, name, input, run.state); }
    catch (e) { result = { ok: false, error: String(/** @type {Error} */ (e).message || e).split('\n')[0].slice(0, 400) }; }
    const done = !!result?.done;
    if (done && result.summary) run.summary = String(result.summary);
    const opened = (name === 'pw_navigate' || result?.navigated) && result?.ok && result.url;
    if (opened) run.visitedUrls.push(String(result.url));
    return { message: { role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, TOOL_RESULT_CHARS) }, done };
}

/**
 * Run the tool calls of one model turn. Answers whether the model said it is done.
 * @param {BrowseRun} run @param {ToolCall[]} toolCalls @param {number} step
 */
async function _runToolCalls(run, toolCalls, step) {
    let done = false;
    const toolMessages = [];
    for (const tc of toolCalls) {
        if (run.isCancelled && run.isCancelled()) return true;
        const one = await _runOneCall(run, tc, step);
        done = done || one.done;
        toolMessages.push(one.message);
        await run.emitFrame();
    }
    run.messages.push(...toolMessages);
    _attachScreenshots(run.messages, run.state);
    return done;
}

/**
 * The step loop. Answers how it ended.
 * @param {BrowseRun} run
 * @returns {Promise<{ steps: number, timedOut: boolean, error?: string }>}
 */
async function _loop(run) {
    let steps = 0;
    while (steps < run.stepCap) {
        if (run.isCancelled && run.isCancelled()) break;
        if (Date.now() > run.deadline) return { steps, timedOut: true };
        steps += 1;
        let response;
        try {
            response = await run.adapter.chat(run.provider.apiKey, run.provider.url, run.modelId, run.messages, {
                maxTokens: 4096, tools: UNIFIED_TOOLS, toolChoice: 'auto',
            });
        } catch (e) {
            return { steps, timedOut: false, error: `llm_error: ${/** @type {Error} */ (e).message}` };
        }
        const toolCalls = Array.isArray(response.toolCalls) ? response.toolCalls : [];
        const text = typeof response.content === 'string' ? response.content : '';
        run.messages.push({ role: 'assistant', content: text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
        if (toolCalls.length === 0) {
            // The model answered in text without a tool: that text is its answer.
            if (text.trim()) run.summary = text.trim();
            break;
        }
        if (await _runToolCalls(run, toolCalls, steps)) break;
    }
    return { steps, timedOut: false };
}

/**
 * The answer: what the model saved, then its closing summary. When it saved
 * nothing, the summary alone if it says something, else the text it read last
 * (so a model that forgot pw_extract still hands back the page it read).
 * @param {string[]} extracted
 * @param {{ summary?: string | null, lastText?: { url: string, text: string } | null }} [extra]
 */
function _finalize(extracted, { summary = null, lastText = null } = {}) {
    const notes = (extracted || []).join('\n\n').trim();
    const said = String(summary || '').trim();
    let joined = notes;
    if (notes && said.length >= 20) joined = `${notes}\n\n**Summary:** ${said}`;
    else if (!notes && said.length >= 40) joined = said;
    else if (!notes && lastText && lastText.text.trim().length >= 20) {
        joined = `${said ? `${said}\n\n` : ''}(No notes were saved; the text last read from ${lastText.url} follows.)\n\n${lastText.text.trim()}`;
    }
    return joined.length > MAX_ANSWER_CHARS
        ? joined.slice(0, MAX_ANSWER_CHARS) + `\n\n[...truncated, ${joined.length} chars total...]`
        : joined;
}

/** @param {BrowseRun} run @param {{ steps: number, timedOut: boolean, error?: string }} end */
function _outcome(run, end) {
    const answer = _finalize(run.state.extracted, { summary: run.summary, lastText: run.state.lastText });
    const base = { answer, visitedUrls: [...new Set(run.visitedUrls)], steps: end.steps, screenshots: run.state.keptShots };
    if (end.error) return { status: 'error', ...base, error: end.error };
    let status = end.timedOut ? 'timeout' : 'ok';
    if ((!answer || answer.trim().length < 20) && !run.state.keptShots.length) status = 'empty';
    return { status, ...base };
}

/**
 * @typedef {{ task: string, startUrl?: string|null, userId?: string|null, orgId?: string|null,
 *   onFrame?: ((b64: string, url: string) => void) | null, onAction?: ((a: { tool: string, summary: string, step: number }) => void) | null,
 *   isCancelled?: (() => boolean) | null, allowedHosts?: string[]|null, maxSteps?: number|null }} RunBrowseArgs
 */

/**
 * The state of one browse: the model, the tool state, the step cap and the deadline.
 * @param {RunBrowseArgs} args @param {BrowseModel} model
 * @returns {BrowseRun}
 */
function _newRun(args, model) {
    const hosts = normalizeAllowedHosts(args.allowedHosts);
    const maxSteps = args.maxSteps;
    const requested = typeof maxSteps === 'number' && Number.isInteger(maxSteps) && maxSteps > 0 ? maxSteps : DEFAULT_MAX_STEPS;
    return {
        ...model, onAction: args.onAction || null, isCancelled: args.isCancelled || null, summary: null, visitedUrls: [], messages: [],
        state: _newState({ allowedHosts: hosts, canSee: model.canSee }),
        stepCap: Math.min(Math.max(requested, 1), MAX_STEPS_CEILING),
        deadline: Date.now() + WALL_CLOCK_MS,
        page: null, ctx: null, emitFrame: async () => {},
    };
}

/**
 * Run the interactive browse loop.
 *
 * `args`: `task` is what the assistant wants read/found/done, `startUrl` an
 * optional URL to open first. `allowedHosts`, when set, confines NAVIGATION to
 * these hosts (case-insensitive exact or dot-suffix match: "example.com" also
 * allows "www.example.com"). Enforced in the route hook AND as a pw_navigate
 * pre-check so the model gets a readable refusal instead of a net error.
 * Subresources (a page's own CDN assets) stay unconstrained — the allowlist
 * scopes where the AGENT may go, not how a page renders. `maxSteps` is a
 * per-call step cap, clamped to the ceiling.
 *
 * @param {RunBrowseArgs} args
 * @returns {Promise<{ status: string, answer: string, visitedUrls: string[], steps: number,
 *   screenshots?: import('./browserAgentTools').KeptShot[], error?: string }>}
 */
async function runBrowseTask(args) {
    try { require('playwright'); }
    catch (_) { return { status: 'error', answer: '', visitedUrls: [], steps: 0, error: 'playwright_not_installed' }; }

    const model = await _resolveModel({ orgId: args.orgId || null, userId: args.userId || null });
    if ('error' in model) return { status: 'error', answer: '', visitedUrls: [], steps: 0, error: model.error };

    const run = _newRun(args, model);
    try {
        const session = await _openSession(run.state.allowedHosts);
        run.ctx = session.ctx;
        run.page = session.page;
        run.emitFrame = _makeFrameEmitter(run.page, args.onFrame || null);

        const systemPrompt = _loadPrompt();
        if (systemPrompt) run.messages.push({ role: 'system', content: systemPrompt });
        const seedNote = await _seed(run, args.startUrl || null);
        const sight = run.state.canSee ? 'You can see images: pw_screenshot shows you the page.' : 'Your model cannot see images: read pages as text; pw_screenshot only with keep:true, for the person.';
        run.messages.push({ role: 'user', content: `Task:\n${String(args.task || '(read the page and summarize it)').slice(0, 4000)}\n\n${sight}\n\n${seedNote}` });
        return _outcome(run, await _loop(run));
    } catch (e) {
        return { status: 'error', answer: _finalize(run.state.extracted), visitedUrls: [...new Set(run.visitedUrls)], steps: 0, screenshots: run.state.keptShots, error: /** @type {Error} */ (e).message };
    } finally {
        try { await run.page?.close(); } catch (err) { ignoreGone('services/browserAgentDriver:closePage', err); }
        try { await run.ctx?.close(); } catch (err) { ignoreGone('services/browserAgentDriver:closeContext', err); }
    }
}

module.exports = {
    runBrowseTask,
    normalizeAllowedHosts,
    hostAllowed,
    _internals: { TOOLS, UNIFIED_TOOLS, _executeTool, _summarizeAction, _finalize, _attachScreenshots, _newState },
};
