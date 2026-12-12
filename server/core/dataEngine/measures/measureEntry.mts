/**
 * An entry of the `measures` list of a measure query or binding: a measure key, or
 * `{ measure: <key>, variant?, share?, ignore?, as? }` (measureVariants.mts reads the rest). Every
 * place that asks which measure an entry reads asks here, so the compiler, the checks at save time
 * and the check before publication agree on what an entry names. Pure.
 */

/** The measure key an entry of `measures` reads, or null when the entry names none. */
export function measureEntryKey(entry: unknown): string | null {
    if (typeof entry === 'string') return entry || null;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const key = (entry as Record<string, unknown>).measure;
    return typeof key === 'string' && key ? key : null;
}

/** The measure keys a `measures` list reads, in order, each once (entries that name none left out). */
export function measureEntryKeys(list: unknown): string[] {
    const out: string[] = [];
    for (const entry of Array.isArray(list) ? list : []) {
        const key = measureEntryKey(entry);
        if (key && !out.includes(key)) out.push(key);
    }
    return out;
}
