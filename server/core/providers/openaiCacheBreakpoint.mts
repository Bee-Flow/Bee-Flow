/**
 * Safe, explicit cache breakpoints for the Studio opt-in. The implicit cache
 * breakpoint remains enabled; this adds one breakpoint at the end of the
 * leading stable system/developer text when the destination is a documented
 * OpenAI or Azure endpoint and the model is in the known GPT-5.6+ catalog.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const {
    getOpenAIModel,
    normalizeOpenAIModelId,
    CACHE_TTL_OPTIONS,
    OPENAI_BASE_URL,
    OPENAI_EU_BASE_URL,
    isEuResidencyUrl,
} = nodeRequire('./openaiModels') as {
    getOpenAIModel: (model: string) => { cacheTtlParam?: string } | null;
    normalizeOpenAIModelId: (model: string) => string;
    CACHE_TTL_OPTIONS: string;
    OPENAI_BASE_URL: string;
    OPENAI_EU_BASE_URL: string;
    isEuResidencyUrl: (url: string) => boolean;
};

type WireTextPart = { type: 'input_text' | 'text'; text: string; [key: string]: unknown };
type WireMessage = { role?: string; content?: string | unknown[]; [key: string]: unknown };
type ApiShape = 'responses' | 'completions';
type StudioOptions = { studioCachePrefix?: unknown; [key: string]: unknown };
type EventHandler = (type: string, data: Record<string, unknown>) => void;

/** Only catalogued models with documented GPT-5.6+ cache parameters qualify. */
export function hasDocumentedBreakpointModel(model: string): boolean {
    const facts = getOpenAIModel(model);
    return !!facts && facts.cacheTtlParam === CACHE_TTL_OPTIONS;
}

/** Azure PTU-M documents breakpoints from GPT-6 onward; GPT-5.6 is Standard-only. */
export function hasDocumentedAzureBreakpointModel(model: string): boolean {
    if (!hasDocumentedBreakpointModel(model)) return false;
    const id = normalizeOpenAIModelId(model);
    return /^gpt-(?:[6-9]|\d{2,})(?:\.|-|$)/.test(id);
}

// A negative capability belongs to a deployment on a particular route.
// Never retain a URL path, query, user information or request content.
export function studioPrefixRoute(model: string, url?: string | null, euResidency?: boolean) {
    return JSON.stringify([httpsHost(url || OPENAI_BASE_URL), !!euResidency, model]);
}

const withBreakpoint = new WeakSet<StudioOptions>();
export function studioCacheOptions(options: StudioOptions, supported: boolean, baseUrl?: string, provider?: string): StudioOptions {
    if (typeof options.studioCachePrefix !== 'boolean') return options;
    const managed = provider === 'azure'
        ? isManagedAzureEndpoint(baseUrl)
        : isManagedOpenAIEndpoint(baseUrl, !!options.euResidency);
    // Custom OpenAI-compatible servers may reject vendor-specific fields.
    // They still benefit from stable ordering. Leave explicit extraBody
    // options and all non-Studio consumers untouched.
    if (!managed) return { ...options, studioCachePrefix: false, promptCacheKey: undefined, studioProxy: true };
    return { ...options, studioCachePrefix: options.studioCachePrefix && supported };
}

export function applyStudioCacheBreakpoint(
    params: Record<string, unknown>, options: StudioOptions, api: ApiShape,
): void {
    if (options.studioCachePrefix !== true || typeof params.model !== 'string'
        || !hasDocumentedBreakpointModel(params.model)) return;
    const key = api === 'responses' ? 'input' : 'messages';
    const original = params[key];
    if (!Array.isArray(original)) return;
    const messages = [...original];
    if (!markStableDeveloperPrefix(messages, api)) return;
    params[key] = messages;
    withBreakpoint.add(options);
    const current = params.prompt_cache_options;
    const existing = current && typeof current === 'object' && !Array.isArray(current)
        ? current as Record<string, unknown> : {};
    params.prompt_cache_options = { ...existing, mode: 'implicit' };
}

export async function studioCacheChat<T>(
    options: StudioOptions,
    send: (requestOptions: StudioOptions) => Promise<T>,
    disable: () => void,
): Promise<T> {
    try {
        return await send(options);
    } catch (error) {
        if (!withBreakpoint.has(options) || !isBreakpointHintRejected(error)) throw error;
        disable();
        return send({ ...options, studioCachePrefix: false });
    }
}

export async function studioCacheStream<T>(
    options: StudioOptions,
    send: (requestOptions: StudioOptions, onEvent: EventHandler) => Promise<T>,
    disable: () => void,
    onEvent: EventHandler,
): Promise<T> {
    let emitted = false;
    const tracked = (type: string, data: Record<string, unknown>): void => {
        emitted = true;
        onEvent(type, data);
    };
    try {
        return await send(options, tracked);
    } catch (error) {
        if (emitted || !withBreakpoint.has(options) || !isBreakpointHintRejected(error)) throw error;
        disable();
        return send({ ...options, studioCachePrefix: false }, onEvent);
    }
}

function httpsHost(url: string | undefined): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
        return parsed.hostname.toLowerCase();
    } catch {
        return null;
    }
}

/** OpenAI-operated endpoints with published prompt-caching behavior only. */
export function isManagedOpenAIEndpoint(baseUrl?: string, euResidency = false): boolean {
    let url = baseUrl || OPENAI_BASE_URL;
    if (euResidency && !isEuResidencyUrl(url)) url = OPENAI_EU_BASE_URL;
    const host = httpsHost(url);
    return host === 'api.openai.com' || host === 'eu.api.openai.com';
}

/** Azure resource endpoints supported by the adapter's documented v1 surface. */
export function isManagedAzureEndpoint(baseUrl?: string): boolean {
    const host = httpsHost(baseUrl);
    return !!host && (
        (host.endsWith('.openai.azure.com') && host.length > '.openai.azure.com'.length)
        || (host.endsWith('.services.ai.azure.com') && host.length > '.services.ai.azure.com'.length)
    );
}

/** A narrowly attributable bad-parameter response for this optional hint. */
export function isBreakpointHintRejected(error: unknown): boolean {
    if (!error || typeof error !== 'object' || (error as { status?: unknown }).status !== 400) return false;
    const value = error as { param?: unknown; error?: { param?: unknown; message?: unknown }; message?: unknown };
    const details = [value.param, value.error?.param, value.error?.message, value.message]
        .filter(item => typeof item === 'string').join(' ');
    return /prompt_cache_(?:breakpoint|options)/i.test(details);
}

function isDeveloperRole(role: string | undefined, api: ApiShape): boolean {
    return role === 'developer' || (api === 'completions' && role === 'system');
}

function leadingDeveloperIndex(messages: unknown[], api: ApiShape): number {
    let last = -1;
    for (let i = 0; i < messages.length; i++) {
        if (!isDeveloperRole((messages[i] as WireMessage | null)?.role, api)) break;
        last = i;
    }
    return last;
}

function markedTextPart(partType: 'input_text' | 'text', text: string): WireTextPart {
    return { type: partType, text, prompt_cache_breakpoint: { mode: 'explicit' } };
}

/**
 * Place one explicit breakpoint on the final text block of the leading
 * system/developer message block. The function only handles already serialized
 * API input, so it cannot forward arbitrary internal/cache marker fields.
 */
export function markStableDeveloperPrefix(messages: unknown, api: ApiShape): boolean {
    if (!Array.isArray(messages)) return false;
    const lastDeveloper = leadingDeveloperIndex(messages, api);
    if (lastDeveloper < 0) return false;

    const message = messages[lastDeveloper] as WireMessage;
    const partType = api === 'responses' ? 'input_text' : 'text';
    if (typeof message.content === 'string') {
        messages[lastDeveloper] = { ...message, content: [markedTextPart(partType, message.content)] };
        return true;
    }
    if (!Array.isArray(message.content) || message.content.length === 0) return false;

    const index = message.content.length - 1;
    const part = message.content[index] as WireTextPart | null;
    if (!part || part.type !== partType || typeof part.text !== 'string') return false;
    if (Object.hasOwn(part, 'prompt_cache_breakpoint')) return false;
    const copy = [...message.content];
    copy[index] = { ...part, ...markedTextPart(partType, part.text) };
    messages[lastDeveloper] = { ...message, content: copy };
    return true;
}
