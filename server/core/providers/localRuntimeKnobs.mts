/**
 * The Ollama and vLLM specifics of the self-hosted adapter (./local.js):
 * what those runtimes are told beyond the OpenAI body, and how Ollama's
 * context window is learned.
 */

import { createRequire } from 'node:module';
import { LATE_SYSTEM_FRAME } from './lateSystemFold.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info(...a: unknown[]): void; warn(...a: unknown[]): void };
const { rememberLocalContextWindow } = nodeRequire('./localModels') as { rememberLocalContextWindow(id: string, tokens: unknown): void };

type Body = { messages?: unknown; tools?: unknown; tool_choice?: unknown; response_format?: unknown; reasoning_effort?: string; thinking_token_budget?: number; [k: string]: unknown };
type Message = { role?: string; content?: unknown; [k: string]: unknown };
type ToolDef = { function?: { name?: string; description?: string; parameters?: unknown } } | null | undefined;

// ─── Ollama keep_alive ───────────────────────────────────────────────────────

// Ollama's own default is 5 minutes: after a short break the next turn pays a
// model load plus a cold prefill of the whole prompt.
const OLLAMA_KEEP_ALIVE_FALLBACK = '30m';

/**
 * The `keep_alive` an Ollama request carries when the caller set none:
 * OLLAMA_KEEP_ALIVE_DEFAULT, 30 minutes when unset, nothing (Ollama's own
 * default) when set empty. A bare number is seconds and goes as a number,
 * because Ollama reads a string as a Go duration ("30m", "2h").
 */
export function ollamaKeepAlive(): string | number | undefined {
    const raw = process.env.OLLAMA_KEEP_ALIVE_DEFAULT;
    if (raw === undefined) return OLLAMA_KEEP_ALIVE_FALLBACK;
    const value = String(raw).trim();
    if (!value) return undefined;
    const n = Number(value);
    return Number.isInteger(n) ? n : value;
}

// ─── Forced tool on Ollama ───────────────────────────────────────────────────

/**
 * A FORCED single-tool call on Ollama, answered as schema-constrained JSON.
 *
 * Ollama's /v1 route has no `tool_choice` at all (openai/openai.go: the
 * request struct has no such field), so the object form llmClient sends is
 * dropped and a forced extraction can come back as prose. What the route does
 * honour is `response_format: json_schema`, which becomes the native `format`
 * grammar. The tool leaves the list (a listed tool could still win over the
 * format), so its name, description and schema go into the prompt instead —
 * Ollama's own advice, since the grammar shapes the output but tells the model
 * nothing about what the fields mean. They ride the LAST user turn, framed as
 * system text, so the cached system prompt is untouched; after a tool result
 * they become a new user turn. The answer arrives as JSON in `content`;
 * llmClient.extractForcedResult reads it there, and falls back to the tool
 * route when nothing parses.
 */
export function forcedToolAsOllamaFormat(body: Body, toolDef: ToolDef): void {
    const fn = toolDef && toolDef.function;
    const schema = fn && fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : null;
    if (!fn || !schema) return;
    delete body.tools;
    delete body.tool_choice;
    body.response_format = { type: 'json_schema', json_schema: { name: fn.name || 'response', schema } };
    const what = fn.name ? `the \`${fn.name}\` step${fn.description ? ` (${fn.description})` : ''}` : 'this step';
    const note = `${LATE_SYSTEM_FRAME}\nAnswer with only a JSON object for ${what}, matching this JSON schema:\n${JSON.stringify(schema)}`;
    const messages: Message[] = Array.isArray(body.messages) ? body.messages : [];
    const last = messages[messages.length - 1];
    if (last && last.role === 'user') {
        messages[messages.length - 1] = Array.isArray(last.content)
            ? { ...last, content: [...last.content, { type: 'text', text: note }] }
            : { ...last, content: `${last.content == null ? '' : String(last.content)}\n\n${note}` };
    } else {
        messages.push({ role: 'user', content: note });
    }
    body.messages = messages;
}

// ─── vLLM reasoning ──────────────────────────────────────────────────────────

// The effort vocabulary every vLLM build accepts (newer ones take more).
const VLLM_EFFORT: Record<string, string> = { minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' };

/**
 * vLLM's own reasoning knobs on top of the template switch, for a request
 * that thinks. `reasoning_effort` is the only control gpt-oss reads there (it
 * ignores enable_thinking); vLLM also derives enable_thinking from it, and the
 * explicit kwarg still wins. Clamped to low/medium/high: older vLLM builds
 * accept no other value, and off is already said by the kwarg.
 * `thinking_token_budget` is vLLM's per-request reasoning cap, the tier's
 * budgetTokens as an integer.
 */
export function applyVllmReasoning(body: Body, options: { reasoningEffort?: unknown; budgetTokens?: unknown }): void {
    body.reasoning_effort = VLLM_EFFORT[String(options.reasoningEffort)] || 'medium';
    const budget = options.budgetTokens;
    if (typeof budget === 'number' && Number.isFinite(budget) && budget >= 1) {
        body.thinking_token_budget = Math.floor(budget);
    }
}

// ─── Ollama context window ───────────────────────────────────────────────────

// Below this, long chats and agent prompts outgrow the window quickly: worth a
// log line naming the operator's fix.
const SMALL_CONTEXT_WARN_TOKENS = 16384;
// /api/ps lists only the models in memory, so a model asked about before its
// first turn is a miss the next turn can still answer. Misses are counted per
// (root, model); a hit is final.
const MAX_MISSES = 3;
const MAX_KEYS = 500;
const learned = new Set<string>();
const misses = new Map<string, number>();

/** The names a tier may use for an /api/ps entry: `name`, `model`, and for a `:latest` tag the bare name. */
function tagNames(entry: { name?: unknown; model?: unknown }): Set<string> {
    const out = new Set<string>();
    for (const raw of [entry.name, entry.model]) {
        if (typeof raw !== 'string' || !raw) continue;
        out.add(raw);
        if (raw.endsWith(':latest')) out.add(raw.slice(0, -':latest'.length));
    }
    return out;
}

/** Record every `context_length` an Ollama `/api/ps` answer carries; returns the names recorded. */
export function rememberOllamaWindows(ps: unknown, root: string): Set<string> {
    const names = new Set<string>();
    const list = ps && typeof ps === 'object' ? (ps as { models?: unknown }).models : null;
    const models = (Array.isArray(list) ? list : []) as Array<{ name?: unknown; model?: unknown; context_length?: unknown }>;
    for (const m of models) {
        const n = Number(m && m.context_length);
        if (!Number.isFinite(n) || n <= 0) continue;
        for (const name of tagNames(m)) {
            names.add(name);
            rememberLocalContextWindow(name, n);
        }
        const label = typeof m.name === 'string' ? m.name : String(m.model);
        if (n < SMALL_CONTEXT_WARN_TOKENS) {
            log.warn(`[LocalProvider] ${label} on ${root} runs with a ${n}-token context window: long chats and agent prompts will be folded early. Raise it with OLLAMA_CONTEXT_LENGTH on the Ollama server.`);
        } else {
            log.info(`[LocalProvider] ${label} on ${root}: context window ${n} tokens`);
        }
    }
    return names;
}

function bounded<T>(collection: Set<T> | Map<T, unknown>, key: T): void {
    if (collection.has(key) || collection.size < MAX_KEYS) return;
    const oldest = collection.keys().next().value;
    if (oldest !== undefined) collection.delete(oldest);
}

/**
 * Learn the window Ollama loaded `model` with. Ollama's default depends on
 * the GPU (4k below 24 GiB of VRAM) and its OpenAI route cannot change it, so
 * a long prompt is silently truncated: the model loses its instructions and
 * tools and no 400 ever reaches the emergency fold. `/api/ps` reports
 * `context_length` per LOADED model.
 */
export async function learnOllamaWindow(root: string, model: string, getPs: () => Promise<unknown>): Promise<void> {
    const key = `${root} ${model}`;
    if (learned.has(key)) return;
    const missed = misses.get(key) || 0;
    if (missed >= MAX_MISSES) return;
    let found = false;
    try {
        found = rememberOllamaWindows(await getPs(), root).has(model);
    } catch (e) {
        log.warn(`[LocalProvider] could not read the loaded models on ${root}: ${(e as Error).message}`);
    }
    if (found) {
        bounded(learned, key);
        learned.add(key);
        misses.delete(key);
        return;
    }
    bounded(misses, key);
    misses.set(key, missed + 1);
}
