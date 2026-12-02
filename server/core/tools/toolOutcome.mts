/**
 * Whether a tool's answer says the call did not work. The step rows of a chat keep the verdict
 * (`failed: true` on the stored history row), so the count of failed steps reads the same while the
 * answer streams and after a reload, when only the first 200 characters of the result are left.
 *
 * Only plain string operations read the text: it is a tool's own answer, not a request, but the
 * checks are the same ones the chat applies to a live result (agent-hub chatToolCallDisplay.ts errorOf).
 */

const NOTHING_FOUND = 'search returned 0 results';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function objectFailed(result: Record<string, unknown>): boolean {
    if (result.noResults === true) return false;
    const error = text(result.error);
    if (error) return !error.toLowerCase().startsWith(NOTHING_FOUND);
    return result.ok === false;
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

/** The history row's `failed` field: present only for a step that did not work. */
export function failedMark(result: unknown): { failed: true } | Record<string, never> {
    return toolFailed(result) ? { failed: true } : {};
}
