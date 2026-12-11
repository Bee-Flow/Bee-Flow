/**
 * How a load run walks the pages of a source (`connector.load.paging`). One kind each:
 *
 *   cursor  the answer carries the next page's token at `path` (the connector's own
 *           `nextPagePath` when there is no `path`); it goes back in the placeholder `param`.
 *           No token: that was the last page.
 *   link    the answer carries the next page's address at `path`; the value of its query
 *           parameter `param` goes in the placeholder of that name. Only that value is taken: the
 *           host and the rest of the address stay the ones the connector names.
 *   offset  the placeholder `param` gets the row offset (0, pageSize, 2 × pageSize, …) and
 *           `limitParam` the page size.
 *   page    the placeholder `param` gets the page number (1, 2, 3, …), `limitParam` the page
 *           size when there is one.
 *
 * `offset` and `page` stop at a page with fewer rows than `pageSize` (at an empty page when there
 * is no page size). `maxPages` stops a run after that many pages (0 or none: no limit): the run
 * ends `truncated`, and the next run of the source goes on from the page after (loadRun.mts). The
 * page token kept in the checkpoint is the text this module hands out, so a run that resumes asks
 * for the same page again.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type Paging = { kind: string; path?: string; param?: string; pageSize?: number; limitParam?: string; maxPages?: number };

/** Rows per page when an `offset` source names no page size. */
export const DEFAULT_OFFSET_PAGE_SIZE = 100;

/** The paging block of a load, or null for a source that answers in one page. */
export function pagingOf(load: unknown): Paging | null {
    const p = isObject(load) && isObject(load.paging) ? load.paging : null;
    if (!p || typeof p.kind !== 'string') return null;
    const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    const whole = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? v as number : undefined);
    return { kind: p.kind, path: text(p.path), param: text(p.param), limitParam: text(p.limitParam), pageSize: whole(p.pageSize), maxPages: whole(p.maxPages) };
}

function pageSizeOf(paging: Paging): number | undefined {
    return paging.kind === 'offset' ? paging.pageSize ?? DEFAULT_OFFSET_PAGE_SIZE : paging.pageSize;
}

/**
 * The placeholders for the request of page `token` (null: the first page), and the connector to
 * run: for `cursor` and `link` with a `path`, the connector reads the next page from there.
 */
export function pageRequest(paging: Paging | null, connector: Obj, token: string | null): { connector: Obj; params: Obj } {
    const params: Obj = {};
    if (!paging) return { connector, params };
    const size = pageSizeOf(paging);
    if (paging.limitParam && size !== undefined) params[paging.limitParam] = size;
    const value = pageParamValue(paging.kind, token);
    if (paging.param && value !== null) params[paging.param] = value;
    const readsNext = (paging.kind === 'cursor' || paging.kind === 'link') && paging.path;
    return { connector: readsNext ? { ...connector, nextPagePath: paging.path } : connector, params };
}

/** What the placeholder `param` gets for page `token`, or null for none (the first page of a cursor or link). */
function pageParamValue(kind: string, token: string | null): string | number | null {
    if (kind === 'offset') return token === null ? 0 : Number(token);
    if (kind === 'page') return token === null ? 1 : Number(token);
    return token;
}

/** The value of query parameter `param` in a next-page address, or null. */
function linkValue(next: unknown, param: string | undefined): string | null {
    if (typeof next !== 'string' || !next || !param) return null;
    try {
        return new URL(next, 'https://placeholder.invalid').searchParams.get(param);
    } catch {
        return null;
    }
}

/** Whether a run that read `pagesRead` pages stops there (`maxPages`). */
export function pageLimitReached(paging: Paging | null, pagesRead: number): boolean {
    return !!paging?.maxPages && pagesRead >= paging.maxPages;
}

/**
 * The token of the page after this one, or null when this was the last: `token` asked for this
 * page, `rows` came back, and `next` is what the answer carried at the next-page path.
 */
export function nextPageToken(paging: Paging | null, token: string | null, rows: number, next: unknown): string | null {
    if (!paging) return null;
    const size = pageSizeOf(paging);
    const lastBySize = size !== undefined ? rows < size : rows === 0;
    if (paging.kind === 'offset') return lastBySize ? null : String((token === null ? 0 : Number(token)) + rows);
    if (paging.kind === 'page') return lastBySize ? null : String((token === null ? 1 : Number(token)) + 1);
    if (paging.kind === 'link') return linkValue(next, paging.param);
    if (paging.kind === 'cursor') return next === null || next === undefined || next === '' ? null : String(next);
    return null;
}
