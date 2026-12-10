/**
 * Whether a tool's answer says the call did not work. The step rows of a chat keep the verdict
 * (`failed: true` on the stored history row), so the count of failed steps reads the same while the
 * answer streams and after a reload, when only the first 200 characters of the result are left.
 *
 * A guard's refusal that steers the model to the right way (the person's own file is changed, not rebuilt; the
 * document a source already has; the selection; a picture nobody pointed at; a per-turn cap) carries `steer: <kind>`
 * (`steered`). For the person that is no failed step: the row keeps the kind (`steered: <kind>`) and the chat shows
 * one calm line for it, without the model-facing text.
 *
 * Only plain string operations read the text: it is a tool's own answer, not a request, but the
 * checks are the same ones the chat applies to a live result (agent-hub chatToolCallDisplay.ts errorOf).
 */

import { stepFacts, type StepFacts } from './stepFacts.mts';

const NOTHING_FOUND = 'search returned 0 results';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function objectFailed(result: Record<string, unknown>): boolean {
    if (result.noResults === true) return false;
    const error = text(result.error);
    if (error) return !error.toLowerCase().startsWith(NOTHING_FOUND);
    return result.ok === false || result.editIncomplete === true;
}

function textFailed(raw: string): boolean {
    const body = raw.trim();
    const lower = body.toLowerCase();
    if (lower.startsWith('[tool blocked') || lower.startsWith('[tool input blocked') || lower.startsWith('error:')) return true;
    const tight = [...body].filter((c) => c.trim() !== '').join('');
    return tight.startsWith('{"error":"') && !tight.toLowerCase().startsWith(`{"error":"${NOTHING_FOUND.split(' ').join('')}`);
}

/** True when the result is a refusal or an error rather than an answer. */
export function toolFailed(result: unknown): boolean {
    if (result && typeof result === 'object' && !Array.isArray(result)) return objectFailed(result as Record<string, unknown>);
    return typeof result === 'string' && textFailed(result);
}

/** The kinds of refusal that steer the model; the chat has a line of its own for each. */
export const STEER_KINDS = ['own_file', 'existing_document', 'selection', 'picture', 'cap'] as const;
export type SteerKind = (typeof STEER_KINDS)[number];

/** A guard's refusal marked as one that steers the model, not a failure. */
export function steered<T extends Record<string, unknown>>(result: T, kind: SteerKind): T & { steer: SteerKind } {
    return { ...result, steer: kind };
}

/** The steer kind of a result object, or null. */
export function steerOf(result: unknown): SteerKind | null {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    const kind = (result as Record<string, unknown>).steer;
    return (STEER_KINDS as readonly unknown[]).includes(kind) ? kind as SteerKind : null;
}

/** The history row's verdict: `steered: <kind>` for a refusal that steers the model, `failed: true` for a step that did not work. */
export function failedMark(result: unknown): { failed: true } | { steered: SteerKind } | Record<string, never> {
    const steer = steerOf(result);
    if (steer) return { steered: steer };
    return toolFailed(result) ? { failed: true } : {};
}

/** How many characters of a result a history row keeps. */
export const RESULT_PREVIEW_CHARS = 200;

/**
 * What a chat's history row keeps of a tool's result: the start of its text, the verdict, and (when the step is named)
 * the facts the step list is built from (./stepFacts.mts: effect, web sources, the names of what it listed).
 */
export interface StoredOutcome extends StepFacts { resultPreview: string; failed?: true; steered?: SteerKind }

export function storedOutcome(result: unknown, step?: { name?: unknown; args?: unknown }): StoredOutcome {
    const text = typeof result === 'string' ? result : JSON.stringify(result || '');
    return { resultPreview: text.slice(0, RESULT_PREVIEW_CHARS), ...failedMark(result), ...(step ? stepFactsOf(step.name, step.args, result) : {}) };
}

/** The facts of a finished step, as `tool_end` sends them and the row stores them. A refusal or an error has none to list. */
export function stepFactsOf(name: unknown, args: unknown, result: unknown): StepFacts {
    return stepFacts(name, args, result, toolFailed(result) || steerOf(result) !== null);
}
