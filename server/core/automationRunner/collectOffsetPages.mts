/** Collect guarded, audited reads into the same envelope as one complete page. */
import { createHash } from 'node:crypto';
import { RunCancelledError } from './runCancelled.mts';

type Summary = { categories: Record<string, number>; groups: Record<string, number>; source: string };
type Result = { output: unknown; dryRunSynthesised?: boolean; piiSummary?: Summary };
type Options = { maxItems: number; signal?: AbortSignal; maxBytes?: number };
type Page = {
    items: unknown[]; total: number; count: number; offset: number; hasMore: boolean; nextOffset: number | null;
    runId?: unknown; truncated?: boolean; message?: string;
};

function incomplete(reason: string): never {
    throw new Error('Automatic pagination incomplete: ' + reason + '.');
}

function validatePage(value: unknown, offset: number, maxItems: number): Page {
    const page = value as Page;
    if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < 0) incomplete('invalid page');
    if (page.total > maxItems) incomplete('collection limit of ' + maxItems + ' items exceeded');
    if (page.offset !== offset || page.count !== page.items.length) incomplete('unexpected offset or count');
    if (!page.count && page.total) incomplete('missing or oversized record at offset ' + offset);
    if (page.truncated && !page.hasMore) incomplete('truncated last page');
    checkContinuation(page);
    return page;
}

function checkContinuation(page: Page) {
    const next = page.offset + page.count;
    if (next > page.total || page.hasMore !== (next < page.total)) incomplete('inconsistent total or hasMore');
    if (page.nextOffset !== (page.hasMore ? next : null)) incomplete('missing or non-contiguous nextOffset');
}

function mergeSummary(sum: Summary | undefined, part: Summary | undefined): Summary | undefined {
    if (!part) return sum;
    if (!sum) return structuredClone(part);
    for (const key of ['categories', 'groups'] as const) {
        for (const [name, count] of Object.entries(part[key])) sum[key][name] = (sum[key][name] || 0) + count;
    }
    return sum;
}

/** A recording can predate the change from one page to all. Never extend it with live rows. */
export function checkRecordedPage(value: unknown, maxItems: number) {
    if (validatePage(value, 0, maxItems).hasMore) incomplete('the recorded answer covers only one page');
}

export async function collectOffsetPages(read: (offset: number) => Promise<Result>, options: Options): Promise<Result> {
    const items: unknown[] = [];
    const seen = new Set<string>();
    let bytes = 0;
    let first: Page | undefined;
    let piiSummary: Summary | undefined;
    for (;;) {
        if (options.signal?.aborted) throw new RunCancelledError();
        const result = await read(items.length);
        if (result.dryRunSynthesised) {
            if (first) incomplete('a later page could not be read');
            return result;
        }
        const page = validatePage(result.output, items.length, options.maxItems);
        first ??= page;
        if (page.total !== first.total || page.runId !== first.runId) incomplete('result set changed');
        const json = JSON.stringify(page.items);
        bytes += Buffer.byteLength(json);
        if (bytes > (options.maxBytes ?? 16 * 1024 * 1024)) incomplete('result size limit exceeded');
        const hash = createHash('sha256').update(json).digest('hex');
        if (seen.has(hash)) incomplete('repeated page');
        seen.add(hash);
        piiSummary = mergeSummary(piiSummary, result.piiSummary);
        items.push(...page.items);
        if (!page.hasMore) break;
    }
    const output = { ...first, items, count: items.length, hasMore: false, nextOffset: null };
    // A size-limited page can still be complete once its contiguous successors were read.
    delete output.truncated;
    delete output.message;
    return { output, ...(piiSummary ? { piiSummary } : {}) };
}
