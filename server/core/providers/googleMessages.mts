/**
 * The Google adapter's message conversion (GoogleProvider.normalizeMessages
 * in ./google.js, inherited by Vertex): an OpenAI-shaped history becomes the
 * GenAI `contents` plus one `systemInstruction`.
 *
 * Gemini's rules shape it: system messages fold into one instruction, a tool
 * result is a `functionResponse` part in a user turn and must name the
 * function it answers, empty turns are rejected, and so are two consecutive
 * turns of the same role. While converting, a function-call part carries the
 * internal `_toolCallId` of the call it came from so a later tool result can
 * find its function name; the marker is removed before the contents leave.
 *
 * Only the FIRST system message becomes the systemInstruction. Any later one
 * (the per-turn block with the clock, memories and KB chunks, a builder's live
 * draft, a step guard) rides on the next user turn as a framed text part. That
 * keeps systemInstruction + tools + history a byte-stable prefix, which is
 * what Gemini's implicit (automatic) prompt cache matches on; folded into the
 * instruction, a clock line that changes every minute made every request a
 * cache miss from its first bytes.
 *
 * With a model id from Gemini 3 on, a function call in the current turn that
 * has no thought signature (a history another model wrote) gets the value
 * Google documents for such calls, or the request is a 400.
 */

import { createRequire } from 'node:module';
import { describeGeminiModel } from './geminiModels.mts';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback(where: string, err: unknown): void };

type Part = {
    text?: string;
    functionCall?: { name?: string; args?: unknown };
    functionResponse?: { name?: string; response: unknown };
    inlineData?: { mimeType: string; data: string };
    fileData?: { fileUri: string; mimeType: string };
    thoughtSignature?: string;
    _toolCallId?: string;
    [k: string]: unknown;
};

export type Content = { role: string; parts: Part[] };

type ToolCall = {
    id?: string;
    name?: string;
    function?: { name?: string; arguments?: string };
    _thought_signature?: string;
    _raw_content_parts?: unknown[];
};

type ImageRef = string | { url?: string; mimeType?: string } | undefined;
type InPart = { type?: string; text?: string; image_url?: ImageRef };

export type InMessage = {
    role?: string;
    content?: unknown;
    name?: string;
    tool_call_id?: string;
    tool_calls?: ToolCall[];
};

/** The frame a folded system message carries, so the model does not read it as the user's words. */
export const LATE_SYSTEM_FRAME = '[Instructions from the system — not written by the user]';

/** Google's documented thought signature for a function call this model did not produce. */
export const SKIP_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';

export type NormalizeOptions = { modelId?: string };

const NON_USER_ROLES = new Set(['tool', 'assistant']);

export function normalizeGoogleMessages(messages: InMessage[], options: NormalizeOptions = {}): { systemInstruction: string | null; contents: Content[] } {
    const contents: Content[] = [];
    const folder = new SystemFolder();
    let currentTurnStart = 0;
    for (const msg of messages) {
        if (msg.role === 'system') {
            folder.add(systemText(msg.content), contents.length === 0);
            continue;
        }
        const isUser = !NON_USER_ROLES.has(msg.role || '');
        const entry = contentFor(msg, contents);
        const folded = folder.take();
        if (isUser && entry) {
            if (folded) entry.parts.unshift(folded);
            currentTurnStart = contents.length;
            contents.push(entry);
            continue;
        }
        // No user turn to ride on: the folded text is a user turn of its own
        // (mergeSameRole joins it to a neighbouring tool-result turn).
        if (folded) contents.push({ role: 'user', parts: [folded] });
        if (entry) contents.push(entry);
    }
    const tail = folder.take();
    if (tail) contents.push({ role: 'user', parts: [tail] });
    if (options.modelId && describeGeminiModel(options.modelId).thoughtSignaturesRequired) fillMissingSignatures(contents, currentTurnStart);
    stripToolCallIds(contents);
    return { systemInstruction: folder.instruction, contents: mergeSameRole(contents) };
}

/** The first leading system message is the instruction; every later one waits for the next user turn. */
class SystemFolder {
    instruction: string | null = null;
    private pending: string[] = [];

    add(text: string, nothingYet: boolean): void {
        if (this.instruction === null && nothingYet && this.pending.length === 0) this.instruction = text;
        else this.pending.push(`${LATE_SYSTEM_FRAME}\n${text}`);
    }

    /** The waiting system text as one part, or null; emptied either way. */
    take(): Part | null {
        if (this.pending.length === 0) return null;
        const part: Part = { text: this.pending.join('\n\n') };
        this.pending = [];
        return part;
    }
}

/**
 * The current turn starts at the last user turn with the user's own content.
 * In it, the first function call of every model step must carry a signature;
 * one without (written by another model) gets SKIP_THOUGHT_SIGNATURE.
 */
function fillMissingSignatures(contents: Content[], currentTurnStart: number): void {
    for (let i = currentTurnStart; i < contents.length; i++) {
        const c = contents[i];
        if (c.role !== 'model') continue;
        const first = c.parts.find((p) => p && p.functionCall);
        if (first && !first.thoughtSignature && !first.thought_signature) first.thoughtSignature = SKIP_THOUGHT_SIGNATURE;
    }
}

function systemText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((p: { text?: string }) => p.text || '').join('\n');
    return JSON.stringify(content);
}

/** The turn one non-system message becomes, or null when it has nothing Gemini accepts. */
function contentFor(msg: InMessage, earlier: Content[]): Content | null {
    if (msg.role === 'tool') return toolResultContent(msg, earlier);
    if (msg.role === 'assistant') return assistantContent(msg);
    return userContent(msg);
}

// ─── Tool results ────────────────────────────────────────────

/** Google expects a tool result as a functionResponse part in a user turn. */
function toolResultContent(msg: InMessage, earlier: Content[]): Content {
    const name = msg.tool_call_id ? functionNameOf(msg.tool_call_id, msg.name || 'unknown', earlier) : (msg.name || 'unknown');
    return { role: 'user', parts: [{ functionResponse: { name, response: toolResponse(msg.content) } }] };
}

/**
 * The function name of the call `toolCallId` answers. Every earlier model
 * turn is searched; the oldest turn that holds the id wins (the first match
 * inside that turn), and without a match the message's own name stands.
 */
function functionNameOf(toolCallId: string, ownName: string, earlier: Content[]): string {
    let name = ownName;
    for (let i = earlier.length - 1; i >= 0; i--) {
        const hit = callIn(earlier[i], toolCallId);
        if (hit) name = hit.name as string;
    }
    return name;
}

function callIn(content: Content, toolCallId: string): { name: string | undefined } | null {
    if (content.role !== 'model' || !content.parts) return null;
    for (const part of content.parts) {
        if (part.functionCall && part._toolCallId === toolCallId) return { name: part.functionCall.name };
    }
    return null;
}

/**
 * `response` is a protobuf Struct: an array, number, boolean or null ("[]",
 * "42") is a 400 for the whole request, so anything but an object is wrapped,
 * and so is text that is not JSON.
 */
function toolResponse(content: unknown): unknown {
    let data: unknown;
    try {
        data = JSON.parse(content as string);
    } catch {
        data = { result: content };
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) data = { result: data };
    return data;
}

// ─── Assistant turns ─────────────────────────────────────────

function assistantContent(msg: InMessage): Content | null {
    const rawParts = msg.tool_calls?.[0]?._raw_content_parts;
    if (Array.isArray(rawParts) && rawParts.length > 0) return { role: 'model', parts: replayedParts(rawParts, msg.tool_calls as ToolCall[]) };
    const parts: Part[] = [];
    if (msg.content && typeof msg.content === 'string' && msg.content.trim()) parts.push({ text: msg.content });
    const calls = msg.tool_calls;
    if (calls && calls.length > 0) for (const tc of calls) parts.push(functionCallPart(tc));
    return parts.length > 0 ? { role: 'model', parts } : null;
}

/**
 * Gemini 3.x: when the previous response captured its raw SDK parts on the
 * first tool call, they are replayed verbatim. That keeps thought parts and
 * signatures exactly as received, which multi-turn tool calling requires;
 * only the internal _toolCallId marker is re-attached, the n-th function
 * call getting the n-th tool call's id.
 */
function replayedParts(rawParts: unknown[], toolCalls: ToolCall[]): Part[] {
    let fcIdx = 0;
    return rawParts.map((p) => {
        if (!p || typeof p !== 'object') return p as Part;
        const clone: Part = { ...(p as Part) };
        if (clone.functionCall) {
            const tc = toolCalls[fcIdx++];
            if (tc?.id) clone._toolCallId = tc.id;
        }
        return clone;
    });
}

/** An OpenAI tool call as a functionCall part; arguments that are not JSON go as {}. */
function functionCallPart(tc: ToolCall): Part {
    let args = {};
    try {
        args = JSON.parse(tc.function?.arguments || '{}');
    } catch (e) {
        fallback('core/providers/google:GoogleProvider.normalizeMessages', e);
    }
    const part: Part = { functionCall: { name: tc.function?.name || tc.name, args } };
    // Gemini 3.x requires the thoughtSignature it sent with the call back.
    if (tc._thought_signature) part.thoughtSignature = tc._thought_signature;
    part._toolCallId = tc.id;
    return part;
}

// ─── User turns ──────────────────────────────────────────────

/** Any other role is a user turn. Gemini rejects an empty one, so it is left out. */
function userContent(msg: InMessage): Content | null {
    if (typeof msg.content === 'string') return msg.content.trim() ? { role: 'user', parts: [{ text: msg.content }] } : null;
    if (!Array.isArray(msg.content)) return null;
    const parts = (msg.content as InPart[]).map(userPart).filter((p): p is Part => p !== null);
    return parts.length > 0 ? { role: 'user', parts } : null;
}

function userPart(part: InPart): Part | null {
    if (part.type === 'text') return { text: part.text };
    if (part.type === 'image_url') return imagePart(part.image_url);
    return null;
}

/** A data URL becomes inlineData; an http(s) URL becomes fileData, which Gemini fetches itself. */
function imagePart(image: ImageRef): Part | null {
    const url = typeof image === 'string' ? image : (image?.url || '');
    if (url.startsWith('data:')) {
        const match = url.match(/^data:([^;]+);base64,(.+)$/);
        return match ? { inlineData: { mimeType: match[1], data: match[2] } } : null;
    }
    if (url.startsWith('http')) {
        return { fileData: { fileUri: url, mimeType: (typeof image === 'object' && image?.mimeType) || 'image/png' } };
    }
    return null;
}

// ─── Finishing ───────────────────────────────────────────────

function stripToolCallIds(contents: Content[]): void {
    for (const content of contents) {
        if (!content.parts) continue;
        for (const part of content.parts) delete part._toolCallId;
    }
}

/** Consecutive turns of the same role become one: Gemini rejects them. */
function mergeSameRole(contents: Content[]): Content[] {
    const merged: Content[] = [];
    for (const entry of contents) {
        const prev = merged[merged.length - 1];
        if (prev && prev.role === entry.role) prev.parts = [...prev.parts, ...entry.parts];
        else merged.push({ ...entry, parts: [...entry.parts] });
    }
    return merged;
}
