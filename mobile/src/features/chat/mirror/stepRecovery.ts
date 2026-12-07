// GENERATED from agent-hub/src/components/chat/MessageItem/stepRecovery.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * A step the assistant recovered from: a call that failed, and later in the same answer the same tool, or any step on
 * the same file, doing its job. The person sees the first as done ("after a second try"), and the count of failed steps
 * counts only what stayed failed: a failure is counted when the answer's last word on that tool or file is a failure.
 * Pure, so the rule is tested without a DOM.
 */

/**
 * Indexes of failed rows that a later row answered well: of the same tool, or about the same file (`files`, lower case,
 * null when a step names none).
 */
export function recoveredSteps(names: ReadonlyArray<string | undefined>, statuses: readonly string[], files: ReadonlyArray<string | null> = []): Set<number> {
    const recovered = new Set<number>();
    const lastDone = new Map<string, number>();
    const lastFileDone = new Map<string, number>();
    names.forEach((name, i) => {
        if (statuses[i] !== 'done') return;
        if (name) lastDone.set(name, i);
        const file = files[i];
        if (file) lastFileDone.set(file, i);
    });
    statuses.forEach((status, i) => {
        if (status !== 'failed') return;
        const name = names[i];
        const file = files[i];
        const bySameTool = !!name && (lastDone.get(name) ?? -1) > i;
        const bySameFile = !!file && (lastFileDone.get(file) ?? -1) > i;
        if (bySameTool || bySameFile) recovered.add(i);
    });
    return recovered;
}
