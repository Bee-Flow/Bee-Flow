import type { FormRecord, JsonValue, TypePatcher } from './types';

/** Draft and patch for both editors. Leave legacy durations untagged. */
type Fields = Record<string, unknown>;

export function extractWait(step: Fields, base: object) {
    return {
        ...base,
        seconds: typeof step.seconds === 'number' ? step.seconds : 5,
        waitMode: step.waitMode || 'duration',
        until: step.until || '',
        callbackTimeoutSeconds: step.callbackTimeoutSeconds ?? 7 * 86400,
    };
}

export function patchWait(patch: Fields, step: Fields, draft: Fields) {
    const mode = draft.waitMode || 'duration';
    if (mode !== 'duration' || step.waitMode) patch.waitMode = mode;
    if (mode === 'duration') patch.seconds = Math.min(86400, Math.max(1, Number(draft.seconds) || 1));
    if (mode === 'until') patch.until = draft.until;
    if (mode === 'callback') patch.callbackTimeoutSeconds = Number(draft.callbackTimeoutSeconds);
}

export function responseOptions(step: FormRecord) {
    return {
        sendWaitCallback: step.sendWaitCallback === true,
        parseResponse: step.parseResponse || 'auto',
        acceptedStatuses: step.acceptedStatuses ?? null,
        encodeUrlValues: step.encodeUrlValues ?? null,
        httpPagination: step.httpPagination ?? null,
    };
}

export const applyResponseOptions: TypePatcher = (patch, step, draft) => {
    if (step.sendWaitCallback || draft.sendWaitCallback) patch.sendWaitCallback = draft.sendWaitCallback === true;
    patch.parseResponse = ['never', 'always'].includes(draft.parseResponse) ? draft.parseResponse : undefined;
    for (const key of ['acceptedStatuses', 'httpPagination', 'encodeUrlValues']) {
        if (draft[key] != null || step[key] !== undefined) patch[key] = draft[key] ?? undefined;
    }
};

/**
 * `retry` in the one shape the runner reads: `{ max, backoffMs }`, where
 * `max` counts the attempts AFTER the first (execution.js loops
 * `for (i = 1; i <= retry.max; i++)` once the first attempt has failed).
 *
 * NOT CLAMPED, on purpose. The editor offers closed lists, so nothing it
 * writes can be out of range; a value outside them came from an AI-built or
 * hand-edited step, and snapping it here would rewrite an author's step on
 * the first unrelated save — the same rule PathField follows. `retry` has no
 * validator to appeal to either (grep automation/validate.js), so a silent
 * clamp would be the only record that the number changed.
 *
 * `backoffMs` is always emitted, 0 included, because the editor always writes
 * both keys: with two spellings for "no wait" (absent and 0) an unrelated
 * edit would keep flipping the step between them.
 *
 * Only positive budgets are normalised here. applyRetryPatch handles the
 * distinction between inheriting and explicitly disabling retries.
 */
export function normalizeRetry(value: JsonValue): { max: number; backoffMs: number } | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const max = Math.round(Number(value.max));
    if (!Number.isFinite(max) || max <= 0) return undefined;
    const backoff = Math.round(Number(value.backoffMs));
    return { max, backoffMs: Number.isFinite(backoff) && backoff > 0 ? backoff : 0 };
}

/** Keep an existing explicit zero byte-identical on unrelated edits. */
export function applyRetryPatch(patch: FormRecord, step: FormRecord, draft: FormRecord): void {
    if (draft.retry?.max === 0) {
        if (step.retry?.max !== 0) patch.retry = { max: 0 };
        return;
    }
    const next = normalizeRetry(draft.retry);
    if (next !== undefined) patch.retry = next;
    else if (step.retry != null) patch.retry = undefined;
}

export function retryDraft(value: JsonValue) {
    return normalizeRetry(value) || (value?.max === 0 ? { max: 0, backoffMs: 0 } : null);
}

export function extractParallel(step: Fields, base: object) {
    return {
        ...base,
        branches: Array.isArray(step.branches) ? step.branches : [],
        joinMode: step.joinMode ?? 'all',
        failOnAnyBranchError: !!step.failOnAnyBranchError,
    };
}

export function patchParallel(patch: Fields, step: Fields, draft: Fields) {
    patch.branches = draft.branches;
    // Editing a label must preserve the defaults of older groups.
    if (step.joinMode !== undefined || draft.joinMode !== 'all') patch.joinMode = draft.joinMode;
    if (step.failOnAnyBranchError !== undefined || draft.failOnAnyBranchError) {
        patch.failOnAnyBranchError = draft.failOnAnyBranchError;
    }
}

export function extractWebhookResponse(step: Fields, base: object) {
    return { ...base, replyStatus: step.replyStatus ?? 200, replyCode: step.replyCode ?? 'ok' };
}

export function patchWebhookResponse(patch: Fields, _step: Fields, draft: Fields) {
    patch.replyStatus = Number(draft.replyStatus);
    patch.replyCode = patch.replyStatus === 204 ? null : draft.replyCode;
}
