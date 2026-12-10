// GENERATED from agent-hub/src/components/chat/MessageItem/stepRecovery.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * A later successful call of the same tool or on the same file can explain
 * a detour. Office edit failures stay visible because later calls can
 * change a different part of the file.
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
        // A later edit can succeed on different operations, or just inspect the file.
        if (name === 'office_edit') return;
        const file = files[i];
        const bySameTool = !!name && (lastDone.get(name) ?? -1) > i;
        const bySameFile = !!file && (lastFileDone.get(file) ?? -1) > i;
        if (bySameTool || bySameFile) recovered.add(i);
    });
    return recovered;
}
