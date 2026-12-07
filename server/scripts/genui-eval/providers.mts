/**
 * A minimal direct call per provider for the eval: one request, one answer, tool calls in a neutral shape.
 * Keys come from the environment (ANTHROPIC_API_KEY, OPENAI_API_KEY, MISTRAL_API_KEY, GEMINI_API_KEY or
 * GOOGLE_API_KEY, and OPENAI_COMPAT_BASE_URL + OPENAI_COMPAT_API_KEY for Scaleway, IONOS, Ollama and the like).
 *
 * A model name picks its provider: claude-* Anthropic, gpt-* / o<digit> OpenAI, mistral-* / ministral-* / magistral-*
 * Mistral, gemini-* Google. `compat:<name>` forces the OpenAI-compatible endpoint, `openai:`, `anthropic:`, `mistral:`
 * and `google:` force the provider (for names that do not follow the pattern).
 */

export interface ToolDef { type: 'function', function: { name: string, description?: string, parameters?: Record<string, unknown> } }
export interface ToolCall { id: string, name: string, args: unknown }
export type Msg =
    | { role: 'user', text: string }
    | { role: 'assistant', text: string, toolCalls: ToolCall[] }
    | { role: 'tool', id: string, name: string, content: string };
export interface Completion { text: string, toolCalls: ToolCall[], tokensIn: number, tokensOut: number, latencyMs?: number }
export type Complete = (system: string, messages: Msg[], tools: ToolDef[]) => Promise<Completion>;

export type ProviderId = 'anthropic' | 'openai' | 'mistral' | 'google' | 'compat';
type Env = Record<string, string | undefined>;
type Json = Record<string, unknown>;

const MAX_OUTPUT_TOKENS = 4096;

export function resolveProvider(model: string): { provider: ProviderId, name: string } {
    const prefixed = /^(compat|openai|anthropic|mistral|google):(.+)$/.exec(model);
    if (prefixed) return { provider: prefixed[1] as ProviderId, name: prefixed[2] as string };
    if (/^claude/.test(model)) return { provider: 'anthropic', name: model };
    if (/^(gpt|o\d|chatgpt)/.test(model)) return { provider: 'openai', name: model };
    if (/^(mistral|ministral|magistral|codestral)/.test(model)) return { provider: 'mistral', name: model };
    if (/^gemini/.test(model)) return { provider: 'google', name: model };
    throw new Error(`Cannot tell the provider of model "${model}": prefix it with compat:, openai:, anthropic:, mistral: or google:.`);
}

/** The environment variables a provider needs, for the plan and the missing-key message. */
export function keyVars(provider: ProviderId): string[] {
    switch (provider) {
        case 'anthropic': return ['ANTHROPIC_API_KEY'];
        case 'openai': return ['OPENAI_API_KEY'];
        case 'mistral': return ['MISTRAL_API_KEY'];
        case 'google': return ['GEMINI_API_KEY|GOOGLE_API_KEY'];
        default: return ['OPENAI_COMPAT_BASE_URL', 'OPENAI_COMPAT_API_KEY'];
    }
}

function need(env: Env, ...names: string[]): string {
    for (const n of names) if (env[n]) return env[n] as string;
    throw new Error(`Missing ${names.join(' or ')} in the environment.`);
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, attempt = 0): Promise<Json> {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    if (res.status === 429 && attempt < 1) {
        await new Promise((r) => setTimeout(r, 5000));
        return postJson(url, headers, body, attempt + 1);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as Json;
}

const asArray = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const asNumber = (v: unknown): number => (typeof v === 'number' ? v : 0);
const parseArgs = (raw: unknown): unknown => {
    if (typeof raw !== 'string') return raw ?? {};
    try { return JSON.parse(raw || '{}'); } catch { return { __invalidJson: raw.slice(0, 200) }; }
};

function anthropic(model: string, env: Env): Complete {
    const key = need(env, 'ANTHROPIC_API_KEY');
    return async (system, messages, tools) => {
        const out: Json[] = [];
        for (const m of messages) {
            if (m.role === 'user') out.push({ role: 'user', content: m.text });
            else if (m.role === 'assistant') {
                const content: Json[] = [];
                if (m.text) content.push({ type: 'text', text: m.text });
                for (const c of m.toolCalls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
                out.push({ role: 'assistant', content });
            } else {
                const block = { type: 'tool_result', tool_use_id: m.id, content: m.content };
                const last = out[out.length - 1];
                if (last && last.role === 'user' && Array.isArray(last.content)) (last.content as Json[]).push(block);
                else out.push({ role: 'user', content: [block] });
            }
        }
        const data = await postJson('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
            model, max_tokens: MAX_OUTPUT_TOKENS, system, messages: out,
            tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters ?? { type: 'object', properties: {} } })),
        });
        const blocks = asArray(data.content);
        const usage = (data.usage ?? {}) as Json;
        return {
            text: blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join(''),
            toolCalls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), args: b.input ?? {} })),
            tokensIn: asNumber(usage.input_tokens) + asNumber(usage.cache_creation_input_tokens) + asNumber(usage.cache_read_input_tokens),
            tokensOut: asNumber(usage.output_tokens),
        };
    };
}

function openAiShape(url: string, headers: Record<string, string>, model: string, tokenParam: string): Complete {
    return async (system, messages, tools) => {
        const out: Json[] = [{ role: 'system', content: system }];
        for (const m of messages) {
            if (m.role === 'user') out.push({ role: 'user', content: m.text });
            else if (m.role === 'assistant') {
                out.push({
                    role: 'assistant', content: m.text || null,
                    ...(m.toolCalls.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
                });
            } else out.push({ role: 'tool', tool_call_id: m.id, content: m.content });
        }
        const data = await postJson(url, headers, { model, [tokenParam]: MAX_OUTPUT_TOKENS, messages: out, ...(tools.length ? { tools } : {}) });
        const message = (asArray(data.choices)[0]?.message ?? {}) as Json;
        const usage = (data.usage ?? {}) as Json;
        return {
            text: typeof message.content === 'string' ? message.content : '',
            toolCalls: asArray(message.tool_calls).map((c, i) => {
                const fn = (c.function ?? {}) as Json;
                return { id: String(c.id ?? `call_${i}`), name: String(fn.name), args: parseArgs(fn.arguments) };
            }),
            tokensIn: asNumber(usage.prompt_tokens),
            tokensOut: asNumber(usage.completion_tokens),
        };
    };
}

/** Gemini rejects some JSON-schema keys; drop the ones that only describe, keep the shape. */
function geminiSchema(node: unknown): unknown {
    if (Array.isArray(node)) return node.map(geminiSchema);
    if (!node || typeof node !== 'object') return node;
    const out: Json = {};
    for (const [k, v] of Object.entries(node as Json)) {
        if (k === 'additionalProperties' || k === '$schema') continue;
        out[k] = geminiSchema(v);
    }
    return out;
}

function google(model: string, env: Env): Complete {
    const key = need(env, 'GEMINI_API_KEY', 'GOOGLE_API_KEY');
    return async (system, messages, tools) => {
        const contents: Json[] = [];
        for (const m of messages) {
            if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.text }] });
            else if (m.role === 'assistant') {
                contents.push({ role: 'model', parts: [...(m.text ? [{ text: m.text }] : []), ...m.toolCalls.map((c) => ({ functionCall: { name: c.name, args: c.args } }))] });
            } else {
                const part = { functionResponse: { name: m.name, response: { result: m.content } } };
                const last = contents[contents.length - 1];
                if (last && last.role === 'user' && Array.isArray(last.parts) && (last.parts as Json[]).some((p) => 'functionResponse' in p)) (last.parts as Json[]).push(part);
                else contents.push({ role: 'user', parts: [part] });
            }
        }
        const data = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key }, {
            systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
            tools: [{ functionDeclarations: tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: geminiSchema(t.function.parameters) })) }],
        });
        const parts = asArray(((asArray(data.candidates)[0]?.content ?? {}) as Json).parts);
        const usage = (data.usageMetadata ?? {}) as Json;
        return {
            text: parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join(''),
            toolCalls: parts.filter((p) => p.functionCall).map((p, i) => {
                const fc = p.functionCall as Json;
                return { id: `g${i}`, name: String(fc.name), args: fc.args ?? {} };
            }),
            tokensIn: asNumber(usage.promptTokenCount),
            tokensOut: asNumber(usage.candidatesTokenCount) + asNumber(usage.thoughtsTokenCount),
        };
    };
}

/** The `complete` function for a model name, or an error naming the missing key. */
export function makeComplete(model: string, env: Env = process.env): Complete {
    const { provider, name } = resolveProvider(model);
    switch (provider) {
        case 'anthropic': return anthropic(name, env);
        case 'google': return google(name, env);
        case 'openai': return openAiShape('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${need(env, 'OPENAI_API_KEY')}` }, name, 'max_completion_tokens');
        case 'mistral': return openAiShape('https://api.mistral.ai/v1/chat/completions', { authorization: `Bearer ${need(env, 'MISTRAL_API_KEY')}` }, name, 'max_tokens');
        default: {
            const base = need(env, 'OPENAI_COMPAT_BASE_URL').replace(/\/+$/, '');
            const keyValue = env.OPENAI_COMPAT_API_KEY;
            return openAiShape(`${base}/chat/completions`, keyValue ? { authorization: `Bearer ${keyValue}` } : {}, name, 'max_tokens');
        }
    }
}
