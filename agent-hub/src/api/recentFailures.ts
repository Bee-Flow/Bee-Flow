// The reference numbers (correlation ids) of the last requests the server failed, in this tab. "Report a problem"
// attaches them, so an administrator (or support, given the number) can find the log lines of what went wrong.
// Only the numbers the server handed out; nothing of the request or the answer.

const MAX = 10;
let refs: string[] = [];

/** The reference of a failed answer's body, if it carries one. */
export function referenceOf(body: unknown): string | null {
    const id = (body as { correlationId?: unknown } | null)?.correlationId;
    return typeof id === 'string' && id.length > 0 && id.length <= 80 ? id : null;
}

/** Remember a reference (newest first, no repeats). */
export function noteFailedReference(ref: string | null | undefined): void {
    if (!ref) return;
    refs = [ref, ...refs.filter((r) => r !== ref)].slice(0, MAX);
}

/** The remembered references, newest first. */
export function recentFailedReferences(): string[] {
    return [...refs];
}

/** Test seam. */
export function _clearFailedReferences(): void {
    refs = [];
}
