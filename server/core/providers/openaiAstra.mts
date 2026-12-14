/**
 * GPT-6.3 Astra's hosted tools. Keep these turns stateless even when the
 * installation normally chains Responses: direct chat sends full tool history.
 * https://developers.openai.com/api/docs/guides/persistent-reasoning
 * https://developers.openai.com/api/docs/guides/tools-video-understanding
 */
export const ASTRA = 'gpt-6.3-astra';

type Message = { role?: string; content?: unknown };
export function hasVideo(messages: Message[]): boolean {
    return messages.some(m => m.role === 'user' && Array.isArray(m.content)
        && m.content.some(p => p?.type === 'input_video_reference'));
}

type Body = {
    reasoning?: { summary?: string; experimental?: unknown };
    tools?: Array<{ type?: string }>;
    include?: string[];
    store?: boolean;
    previous_response_id?: string;
    background?: boolean;
    truncation?: unknown;
    conversation?: unknown;
};

export function applyHostedTools(body: Body, persistent: boolean, video: boolean): void {
    if (!persistent && !video) return;
    if (body.background || body.conversation || (persistent && body.truncation)) {
        throw new Error('Astra hosted tools require a foreground Responses request without conversation or truncation.');
    }
    body.store = false;
    delete body.previous_response_id;
    body.include = [...new Set([...(body.include || []), 'reasoning.encrypted_content'])];
    const tools: object[] = (body.tools || []).filter(t => t.type !== 'clock' && t.type !== 'video_read');
    if (persistent) {
        const summary = body.reasoning?.summary;
        body.reasoning = { experimental: { persistent: { deadline: '24h' } }, ...(summary ? { summary } : {}) };
        tools.push({ type: 'clock' });
    }
    if (video) tools.push({ type: 'video_read', execution: 'server' });
    body.tools = tools;
}

export function sdkOptions(options: { signal?: AbortSignal; reasoningEffort?: string; timeoutMs?: number }) {
    const signal = options.signal ? { signal: options.signal } : undefined;
    if (options.reasoningEffort !== 'persistent') return signal;
    // Keep cancellation and shorter caller deadlines. Never retry a long job automatically in the SDK.
    return { ...signal, timeout: options.timeoutMs || 86_400_000, maxRetries: 0 };
}

type Item = { type?: string; encrypted_content?: string; call_id?: string };
type Replay = { reasoningItems?: Item[]; reasoningModel?: string; tool_calls?: { id?: string }[] };

// Keep the ordered output private to this process. The existing reasoning
// array travels by identity through sanitizeMessages and the tool loops.
// Serialized histories or client-supplied fields cannot manufacture a replay.
const outputs = new WeakMap<Item[], Item[]>();

export function captureItems(output: (Item | null)[], full: boolean): Item[] {
    const items = output.filter((i): i is Item => !!i);
    const encrypted = items.filter(i => i.type === 'reasoning' && i.encrypted_content);
    if (full && items.some(i => i.type === 'function_call')) outputs.set(encrypted, items);
    return encrypted;
}

export function hasReplay(items: unknown): boolean {
    return Array.isArray(items) && (items.length > 0 || outputs.has(items));
}

export function replayOutput(message: Replay, model?: string): Item[] | undefined {
    if (model !== ASTRA || message.reasoningModel !== model || !message.reasoningItems) return;
    const items = outputs.get(message.reasoningItems);
    if (!items) return;
    const calls = items.filter(i => i.type === 'function_call');
    if (calls.length !== message.tool_calls?.length || calls.some(c => !message.tool_calls?.some(t => t.id === c.call_id))) return;
    return items;
}
