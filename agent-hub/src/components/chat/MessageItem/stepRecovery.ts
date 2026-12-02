/**
 * A step the assistant recovered from: a call that was refused, and the same tool called again later in the
 * same answer and doing its job. The person sees the first as done ("after a second try"), and the count of
 * failed steps counts only what stayed failed. Pure, so the rule is tested without a DOM.
 */

/** Indexes of failed rows that a later row of the same tool answered well. */
export function recoveredSteps(names: ReadonlyArray<string | undefined>, statuses: readonly string[]): Set<number> {
    const recovered = new Set<number>();
    const lastDone = new Map<string, number>();
    names.forEach((name, i) => { if (name && statuses[i] === 'done') lastDone.set(name, i); });
    statuses.forEach((status, i) => {
        const name = names[i];
        if (status === 'failed' && name && (lastDone.get(name) ?? -1) > i) recovered.add(i);
    });
    return recovered;
}
