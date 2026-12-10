/**
 * A read that hit the statement deadline, on either engine, and what a caller
 * says about it.
 *
 *   SQLite    the statement runner kills the statement after its deadline:
 *             StatementTimeoutError, code 'statement_timeout'.
 *   Postgres  the server cancels it (SQLSTATE 57014); mapPgError turns that into
 *             code 'statement_timeout' and keeps the raw error as `cause`.
 *
 * Every read path answers the same code, `query_timeout`, so a client can say
 * "this read is too slow" instead of "something broke": the builder tools with
 * the fields of the read and a fix, the REST routes and the batch runner with a
 * 504, ai_generate context with a note. The answer names field keys only, never
 * a value from the read or a row.
 */

export const QUERY_TIMEOUT = 'query_timeout';

const TIMEOUT_CODES = new Set(['statement_timeout', '57014', QUERY_TIMEOUT]);

/** Whether this error (or the error it wraps) is a read that ran out of time. */
export function isQueryTimeout(err: unknown): boolean {
    let e: unknown = err;
    for (let depth = 0; depth < 3 && e && typeof e === 'object'; depth++) {
        const o = e as { code?: unknown; name?: unknown; cause?: unknown };
        if (typeof o.code === 'string' && TIMEOUT_CODES.has(o.code)) return true;
        if (o.name === 'StatementTimeoutError') return true;
        e = o.cause;
    }
    return false;
}

type Read = { filter?: unknown; filters?: unknown; search?: unknown; sort?: unknown; orderBy?: unknown };

const MAX_FIELDS = 20;
/** Text operators that read every row unless the field has a word index. */
const SCAN_OPS = new Set(['contains', 'notContains', 'startsWith', 'endsWith', 'search']);

function isObject(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function walkFilter(entry: unknown, visit: (clause: Record<string, unknown>) => void, depth: number): void {
    if (depth > 6) return;
    if (Array.isArray(entry)) { for (const e of entry) walkFilter(e, visit, depth + 1); return; }
    if (!isObject(entry)) return;
    if (Array.isArray(entry.any)) walkFilter(entry.any, visit, depth + 1);
    else if (Array.isArray(entry.all)) walkFilter(entry.all, visit, depth + 1);
    else if (entry.not !== undefined) walkFilter(entry.not, visit, depth + 1);
    else visit(entry);
}

function sortFields(sort: unknown): string[] {
    const list = Array.isArray(sort) ? sort : [sort];
    return list.filter(isObject).map((s) => s.field).filter((f): f is string => typeof f === 'string' && !!f);
}

/** The field keys a read filters, searches or sorts on, in that order, each once. */
export function readFieldKeys(read: Read): string[] {
    const out: string[] = [];
    const add = (f: unknown) => { if (typeof f === 'string' && f && !out.includes(f) && out.length < MAX_FIELDS) out.push(f); };
    walkFilter(read.filter ?? read.filters, (c) => add(c.field), 0);
    if (isObject(read.search) && Array.isArray(read.search.fields)) for (const f of read.search.fields) add(f);
    for (const f of sortFields(read.sort)) add(f);
    for (const f of sortFields(read.orderBy)) add(f);
    return out;
}

/** The fields read with a text operator (contains, startsWith …) or the search group: the usual cause. */
function scannedFields(read: Read): string[] {
    const out: string[] = [];
    const add = (f: unknown) => { if (typeof f === 'string' && f && !out.includes(f)) out.push(f); };
    walkFilter(read.filter ?? read.filters, (c) => { if (typeof c.op === 'string' && SCAN_OPS.has(c.op)) add(c.field); }, 0);
    if (isObject(read.search) && Array.isArray(read.search.fields)) for (const f of read.search.fields) add(f);
    return out.slice(0, MAX_FIELDS);
}

/**
 * The tool answer for a read that timed out: `{ error, code: 'query_timeout',
 * fields, _fixHint }`. `read` is the parsed read (filter, search, sort, orderBy).
 */
export function queryTimeoutAnswer(read: Read): { error: string; code: string; fields: string[]; _fixHint: string } {
    const fields = readFieldKeys(read);
    const scanned = scannedFields(read);
    const hint = [
        'Make the read cheaper, then run it again.',
        'Give the fields it filters or sorts on an index: the field option "indexed": true (or the table option "indexes").',
        `To find words in a long text field, give that field "fulltext": true and filter it with op "search" instead of contains, startsWith or endsWith${scanned.length ? ` (read with a text match here: ${scanned.join(', ')})` : ''}.`,
        'Or narrow the read first with an eq filter on an indexed field.',
    ].join(' ');
    return {
        error: 'The read took too long and was stopped by the database.',
        code: QUERY_TIMEOUT,
        fields,
        _fixHint: hint,
    };
}
