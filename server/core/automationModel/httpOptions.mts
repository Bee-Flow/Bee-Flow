/** Shared contract for validation, builder tools and execution. Missing
 * acceptedStatuses preserves the original "every response is data" rule. */
export interface HttpPagination {
    mode: 'nextUrl' | 'cursor' | 'page';
    itemsPath?: string;
    nextPath?: string;
    parameter?: string;
    start?: number;
    increment?: number;
    pageSize?: number;
    maxPages?: number;
}

interface HttpOptions {
    encodeUrlValues?: unknown;
    acceptedStatuses?: unknown;
    sendWaitCallback?: unknown;
    httpPagination?: unknown;
    method?: unknown;
    parseResponse?: unknown;
    askOnce?: unknown;
    cacheInto?: unknown;
    blockPrivateTargets?: unknown;
}

export const MAX_PAGES = 100;
export const MAX_PAGE_ITEMS = 10_000;
export const DEFAULT_STATUSES = '200-299';

/** A visible cache can write a table row even when the HTTP method is GET. */
export function cacheTableId(cache: unknown): string | null {
    if (!cache || typeof cache !== 'object' || Array.isArray(cache) || !('datatableId' in cache)) return null;
    return typeof cache.datatableId === 'string' ? cache.datatableId.trim() || null : null;
}

function parseCode(value: string) {
    const n = Number(value.trim());
    return Number.isInteger(n) && n >= 100 && n <= 599 && String(n) === value.trim() ? n : null;
}

/** Bare status codes and inclusive ranges, e.g. "200-299,404". */
function ranges(spec: unknown): Array<[number, number]> | null {
    if (typeof spec !== 'string' || !spec || spec.length > 200) return null;
    const result: Array<[number, number]> = [];
    for (const token of spec.split(',')) {
        const [low, high = low, extra] = token.split('-');
        const from = parseCode(low);
        const to = parseCode(high);
        if (extra !== undefined || !from || !to || from > to) return null;
        result.push([from, to]);
    }
    return result;
}

export function acceptsStatus(step: HttpOptions, status: number): boolean {
    const spec = step.acceptedStatuses ?? (step.httpPagination ? DEFAULT_STATUSES : 'all');
    return spec === 'all' || !!ranges(spec)?.some(([lo, hi]) => status >= lo && status <= hi);
}

function bounded(n: unknown, min: number, max: number): boolean {
    return n === undefined || (typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max);
}

const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor']);
function field(value: unknown): boolean {
    return typeof value === 'string' && value.length <= 256 && value.split('.').every(s => s.trim() && !unsafeKeys.has(s));
}

function pagingError(step: HttpOptions, p: HttpPagination) {
    if (String(step.method || 'GET').toUpperCase() !== 'GET') return 'Pagination requires GET.';
    if (step.parseResponse === 'never') return 'Pagination requires a JSON response.';
    if (step.askOnce || step.cacheInto) return 'Turn off response reuse before reading multiple pages.';
    if (step.blockPrivateTargets === false) return 'Keep private address blocking on for pagination.';
    if (!p || typeof p !== 'object' || !['nextUrl', 'cursor', 'page'].includes(p.mode)) return 'Choose a supported pagination mode.';
    if (!bounded(p.maxPages, 1, MAX_PAGES)) return 'Choose a limit between 1 and 100 pages.';
    if (p.itemsPath !== undefined && p.itemsPath !== '' && !field(p.itemsPath)) return 'Enter a JSON field path for the list.';
    return modeError(p);
}

function modeError(p: HttpPagination) {
    if (p.mode !== 'page' && !field(p.nextPath)) return 'Enter a JSON field path for the next URL or cursor.';
    if (p.mode !== 'nextUrl' && !field(p.parameter)) return 'Enter the name of the page or cursor query parameter.';
    if (!bounded(p.start, 0, 1_000_000_000) || !bounded(p.increment, 1, 1_000_000)) return 'Use a nonnegative start and a positive page increment.';
    if (!bounded(p.pageSize, 1, MAX_PAGE_ITEMS)) return 'Enter a page size between 1 and 10000.';
    return null;
}

export function httpOptionsProblem(step: HttpOptions) {
    if (step.encodeUrlValues !== undefined && typeof step.encodeUrlValues !== 'boolean') {
        return { field: 'encodeUrlValues', message: 'Choose whether to encode mapped URL values.' };
    }
    if (step.sendWaitCallback === true && step.acceptedStatuses !== undefined && step.acceptedStatuses !== DEFAULT_STATUSES) {
        return { field: 'acceptedStatuses', message: 'Callback delivery requires the 200-299 response policy.' };
    }
    if (step.acceptedStatuses !== undefined && step.acceptedStatuses !== 'all' && !ranges(step.acceptedStatuses)) {
        return { field: 'acceptedStatuses', message: 'Enter HTTP status codes or ranges separated by commas, such as 200-299,404.' };
    }
    if (step.httpPagination !== undefined) {
        const message = pagingError(step, step.httpPagination as HttpPagination);
        if (message) return { field: 'httpPagination', message };
    }
    return null;
}
