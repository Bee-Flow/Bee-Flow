import { MAX_PAGES, type HttpPagination } from '../automationModel/httpOptions.mts';
import type { Progress } from './actionAttempts.js';

type Page = { output: Record<string, unknown>; dryRunSynthesised?: boolean };
type State = { next: string; seen: Set<string>; items: unknown[]; bytes: number };
type PageProgress = Progress & { pages?: State };

function stop(message: string): never {
    throw Object.assign(new Error('http_request: ' + message), { errorClass: 'http_pagination', retryable: false });
}

/** A literal property (including @odata.nextLink) or a path of own fields.
 * The server's URL and cursor are data. Never interpolate them as templates. */
function at(value: unknown, path = ''): unknown {
    if (!path) return value;
    if (value && typeof value === 'object' && Object.hasOwn(value, path)) return (value as Record<string, unknown>)[path];
    for (const key of path.split('.')) {
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
        value = (value as Record<string, unknown>)[key];
    }
    return value;
}

function parameterUrl(base: string, p: HttpPagination, value: string): string {
    const url = new URL(base);
    url.searchParams.set(p.parameter!, value);
    return url.href;
}

function nextLink(raw: unknown, base: string): string {
    if (typeof raw !== 'string' || raw.length > 8192) stop('Expected a next-page URL.');
    let url: URL;
    try { url = new URL(raw, base); } catch { stop('Invalid next-page URL.'); }
    if (url.origin !== new URL(base).origin || url.username || url.password) stop('The next page must use the original origin without embedded credentials.');
    url.hash = '';
    return url.href;
}

function following(p: HttpPagination, state: State, base: string, data: unknown, size: number): string | null {
    if (p.mode === 'page') {
        if (!size || (p.pageSize && size < p.pageSize)) return null;
        return parameterUrl(base, p, String((p.start ?? 1) + (p.increment ?? 1) * (state.seen.size + 1)));
    }
    const raw = at(data, p.nextPath);
    if (raw === null || raw === undefined || raw === '') return null;
    if (p.mode === 'nextUrl') return nextLink(raw, state.next);
    if ((typeof raw !== 'string' && typeof raw !== 'number') || String(raw).length > 4096) stop('Expected a page cursor.');
    return parameterUrl(base, p, String(raw));
}

interface Collection {
    config: HttpPagination;
    initialUrl: string;
    progress: PageProgress;
    read: (url: string) => Promise<Page>;
    maxItems: number;
    maxBytes: number;
}

function collect(state: State, rows: unknown[], options: Collection) {
    if (state.items.length + rows.length > options.maxItems) stop(`The combined response exceeds ${options.maxItems} records.`);
    const extra = Buffer.byteLength(JSON.stringify(rows)) - 2 + (state.items.length && rows.length ? 1 : 0);
    if (state.bytes + extra > options.maxBytes) stop('The combined response exceeds 1 MiB.');
    for (const row of rows) state.items.push(row);
    state.bytes += extra;
}

/** Every page calls the ordinary HTTP execution path, including the grant
 * lookup and both privacy guards. Only a fully validated page is checkpointed.
 * A retry resumes at the failed URL. No partial data is sent downstream. */
export async function collectHttpPages(options: Collection): Promise<Page> {
    const { config: p, initialUrl, progress, read } = options;
    const base = new URL(initialUrl);
    base.hash = '';
    const state = progress.pages ??= {
        next: p.mode === 'page' ? parameterUrl(base.href, p, String(p.start ?? 1)) : base.href,
        seen: new Set<string>(), items: [], bytes: 2,
    };
    for (;;) {
        if (state.seen.has(state.next)) stop('The service repeated a page URL or cursor.');
        if (state.seen.size >= (p.maxPages ?? MAX_PAGES)) stop(`The page limit was reached after ${state.seen.size} pages and ${state.items.length} records. The result is incomplete.`);
        if (state.seen.size) await progress.checkCancel?.();
        const page = await read(state.next);
        if (page.dryRunSynthesised) return page;
        const rows = at(page.output.data, p.itemsPath);
        if (!Array.isArray(rows)) stop('The selected JSON field is not a list. Check the list path and response format.');
        const next = following(p, state, base.href, page.output.data, rows.length);
        collect(state, rows, options);
        state.seen.add(state.next);
        progress.completed = state.seen.size;
        if (next === null) return {
            output: {
                ...page.output, data: state.items, body: JSON.stringify(state.items),
                pageCount: state.seen.size, itemCount: state.items.length, complete: true,
            },
        };
        state.next = next;
    }
}
