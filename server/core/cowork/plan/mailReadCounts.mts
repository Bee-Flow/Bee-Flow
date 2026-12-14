/** Counts from the actual Nextcloud Mail tool result. Neither titles nor previews are a data source. */
export interface MailReadCounts {
    kind: 'accounts' | 'mailboxes' | 'messages' | 'read';
    count: number;
    /** Successful calls. A search returning zero messages differs from no search at all. */
    checked: number;
    failed: number;
    skipped: number;
    reauth: number;
}

const KINDS = new Map<string, MailReadCounts['kind']>([
    ['nextcloud_mail_list_accounts', 'accounts'],
    ['nextcloud_mail_list_mailboxes', 'mailboxes'],
    ['nextcloud_mail_search', 'messages'],
    ['nextcloud_mail_read', 'read'],
]);

type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v);
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const readable = (v: unknown): v is Data => object(v) && !v.__truncated__ && !v._dryRunSynthesised && !v.error;

/** Do not infer the contents of a cut payload, a simulated answer or an unknown response. */
function addRead(totals: MailReadCounts, output: unknown): boolean {
    if (!readable(output)) return false;
    if (totals.kind === 'read') {
        if (output.id == null) return false;
        totals.count++;
    } else {
        const rows = output[totals.kind];
        if (!Array.isArray(rows)) return false;
        totals.count += rows.length;
        if (totals.kind === 'accounts') totals.reauth += rows.filter((a: unknown) => object(a) && a.oauthNeedsReauth === true).length;
    }
    totals.checked++;
    return true;
}

/** Keep errors separate from successful reads, including a successful empty search. */
function addResults(totals: MailReadCounts, results: unknown[]): boolean {
    for (const result of results) {
        if (!object(result)) return false;
        if (result.status === 'error') totals.failed++;
        else if (result.status !== 'success' || !addRead(totals, result.output)) return false;
    }
    return true;
}

/** A forEach has one output per item, including error slots and an optional iteration cap. */
export function mailReadCounts(tool: string | null, output: unknown): MailReadCounts | undefined {
    const kind = tool && KINDS.get(tool);
    if (!kind || !readable(output)) return;
    const totals: MailReadCounts = { kind, count: 0, checked: 0, failed: 0, skipped: 0, reauth: 0 };
    if (!Array.isArray(output.results)) return addRead(totals, output) ? totals : undefined;
    if (output.iterations !== output.results.length || output.skipped) return;
    if (!addResults(totals, output.results)) return;
    if (output.failed != null && output.failed !== totals.failed) return;
    if (output.succeeded != null && output.succeeded !== totals.checked) return;
    if (output.truncated) {
        if (!natural(output.skippedItems)) return;
        totals.skipped = output.skippedItems;
    }
    return totals;
}
