// @typecheck strict
/**
 * Bounded-concurrency parallel mapper.
 *
 * Runs `fn(item)` for each item in `items`, with at most `concurrency` calls
 * in flight at any time. Resolves to an array of results in input order.
 *
 * Used by: the researchers of an Investigate run
 * (usecases/ai/directChat/research/researchPhase.mts).
 * @param {number} concurrency
 * @template T, R
 * @param {T[]} items
 * @param {(item: T, index: number) => Promise<R> | R} fn
 * @returns {Promise<R[]>}
 */
async function mapWithConcurrency(items, concurrency, fn) {
    const list = Array.isArray(items) ? items : [];
    const out = new Array(list.length);
    let cursor = 0;
    const cap = Math.max(1, Math.min(concurrency || 1, list.length));
    const worker = async () => {
        while (true) {
            const idx = cursor++;
            if (idx >= list.length) return;
            out[idx] = await fn(list[idx], idx);
        }
    };
    const workers = Array.from({ length: cap }, () => worker());
    await Promise.all(workers);
    return out;
}

module.exports = { mapWithConcurrency };
