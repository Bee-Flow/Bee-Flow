/**
 * Pieces of an OpenAI / Azure request body that need no adapter state, split
 * out of ./openai.js: the storage switch, the user's safety identifier, which
 * encrypted reasoning may be replayed, the Responses tool list and the native
 * structured-output format.
 */

import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { qualifiesForStrict } = nodeRequire('./openaiModelCaps') as { qualifiesForStrict: (schema: unknown) => boolean };

/**
 * Whether Responses requests ask OpenAI to store them. Off by default, like
 * Azure: `store: true` keeps every prompt and answer at OpenAI as application
 * state for at least 30 days, while Bee Flow keeps the conversation itself.
 * Without storage the full history goes with every request (prompt caching
 * works the same), no turn chains via previous_response_id, and the encrypted
 * reasoning items come back to be replayed between tool rounds.
 * OPENAI_RESPONSES_STORE=1 (or true/on/yes) opts back in to storage and chaining.
 */
export function responsesStoreFromEnv(): boolean {
    const raw = String(process.env.OPENAI_RESPONSES_STORE || '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

/**
 * OpenAI's `safety_identifier` for a user (the replacement of the deprecated
 * `user` field): HMAC-SHA256 of the user id under a key derived from
 * SESSION_SECRET with a label of its own (so it shares no key with the session
 * cookies), as 64 hex characters (the API allows 128). Stable per user,
 * meaningless outside this install. Null without a secret: then nothing is
 * sent rather than something guessable.
 */
export function safetyIdentifierFor(userId: unknown): string | null {
    const secret = process.env.SESSION_SECRET;
    if (!secret) return null;
    const key = createHmac('sha256', secret).update('beeflow:openai-safety-identifier:v1').digest();
    return createHmac('sha256', key).update(String(userId)).digest('hex');
}

type ReplayMessage = { role?: string; reasoningItems?: unknown; reasoningModel?: unknown; tool_calls?: unknown[] };

/**
 * Should this message's encrypted reasoning go back to `replayModel`? Only
 * an assistant message with the tool calls the reasoning led to (a reasoning
 * item without its following item is a 400), and only to the model that wrote
 * it: a stage swap mid-turn drops it rather than risk the request.
 */
export function replaysReasoning(m: ReplayMessage, replayModel: string | undefined): boolean {
    if (m.role !== 'assistant' || !Array.isArray(m.reasoningItems) || !m.tool_calls?.length) return false;
    return !m.reasoningModel || !replayModel || m.reasoningModel === replayModel;
}

type ToolDef = {
    name?: string; description?: unknown; parameters?: unknown; strict?: boolean;
    function?: { name?: string; description?: unknown; parameters?: unknown; strict?: boolean };
};

/**
 * Our internal OpenAI-Chat-shaped tool definitions in the Responses API's flat
 * shape, each with an explicit `strict`. `strict` is what makes a tool call
 * reliably match its schema, but it rides on structured outputs, which reject
 * any object that is not fully closed and fully required, so a blanket
 * `strict: true` would turn working tool calls into 400s: qualifiesForStrict
 * checks first. Never left out either: the API attempts strict mode by
 * default, so a schema that cannot satisfy it says false.
 */
export function responsesTools(tools: ToolDef[]): Array<Record<string, unknown>> {
    return tools.map(t => {
        const parameters = t.function?.parameters || t.parameters || {};
        const wantsStrict = t.function?.strict ?? t.strict;
        return {
            type: 'function',
            name: t.function?.name || t.name,
            description: t.function?.description || t.description || '',
            parameters,
            strict: wantsStrict !== false && qualifiesForStrict(parameters),
        };
    });
}

type ResponseFormat = {
    type?: string; name?: string; strict?: boolean; schema?: unknown; properties?: unknown;
    json_schema?: { name?: string; schema?: unknown; strict?: boolean };
};

/**
 * Native structured output in the Responses shape (`text.format`; the Chat
 * Completions path wraps it in `response_format`), or null when nothing was
 * requested.
 */
export function structuredOutputFormat(options: { responseFormat?: ResponseFormat; responseSchema?: ResponseFormat } = {}): Record<string, unknown> | null {
    const rf = options.responseFormat || options.responseSchema;
    if (!rf) return null;
    // Already in Chat Completions' {type:'json_schema', json_schema:{…}} shape.
    if (rf.type === 'json_schema' && rf.json_schema) {
        const js = rf.json_schema;
        return { type: 'json_schema', name: js.name || 'response', schema: js.schema, strict: js.strict !== false && qualifiesForStrict(js.schema) };
    }
    if (rf.type === 'json_object' || rf.type === 'text') return { type: rf.type };
    // A bare JSON Schema.
    if (rf.schema || rf.properties) {
        const schema = rf.schema || rf;
        return { type: 'json_schema', name: rf.name || 'response', schema, strict: rf.strict !== false && qualifiesForStrict(schema) };
    }
    return null;
}
