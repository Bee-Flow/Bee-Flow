// Requests typed from the server's own contract. The key of every call is an
// operation of apiTypes.generated.ts ('<METHOD> <path template>', generated from
// docs/static/openapi.json), so the path, its parameters, the query and the
// request body are checked against the route's zod schemas at compile time.
//
// No transport of its own: apiRequest/apiJson go through mutate() (a non-2xx
// throws a RefusedError with the server's error text), apiFetch through
// authFetch (the caller reads `res.ok` itself). Both add the session, CSRF and
// client headers as they always do. The init sent is the one a hand-written
// call would send: no `method` for a GET, and a JSON body is
// `JSON.stringify(body)` with `Content-Type: application/json`.
//
// The spec describes no responses: apiJson resolves to the type the caller
// declares (`const rows: Row[] = await apiJson(...)`), unknown otherwise.
//
// `sealed: '<route id>'` sends the call through the transport seal (api/pqSeal.ts): the JSON
// body goes out sealed to the server's public key and the answer is opened before the caller
// sees it, as the Response the server would otherwise have sent. The route id is the one the
// server mounted the seal under (shared/pqSeal/routes.mjs).

import type { ApiOperationKey, ApiOperations, NoParams } from './apiTypes.generated';
import type { AuthFetchOptions } from '../utils/helpers';
// Through mutate.ts, which re-exports API_BASE and authFetch: a test that swaps either
// module (utils/helpers or api/mutate) reaches the typed calls as it reached the hand-written ones.
import { API_BASE, authFetch, checked, mutate } from './mutate';
import type { PqSealRouteId, SealedAnswer } from './pqSeal';
import { createPqSeal } from './pqSeal';

type Operation<K extends ApiOperationKey> = ApiOperations[K];

/**
 * The request body an operation declares. A caller whose value is typed wider than the
 * schema (a `string` state the UI only ever fills with one of the enum values) names the
 * field it narrows: `mode as ApiBody<'PATCH /api/x/{id}'>['mode']`.
 */
export type ApiBody<K extends ApiOperationKey> = NonNullable<Operation<K>['body']>;

/** The fetch init a call may add: headers, signal, keepalive, or a raw body (FormData, Blob). */
type ApiInit = Omit<AuthFetchOptions, 'method'>;

interface CallParts<K extends ApiOperationKey> {
    /** The query string, from the route's query schema (a URLSearchParams is sent as it is). */
    query?: Operation<K>['query'] | URLSearchParams;
    /** A JSON body, checked against the route's body schema. */
    body?: Operation<K>['body'];
    init?: ApiInit;
    /** Send through the transport seal, under this route id (shared/pqSeal/routes.mjs). */
    sealed?: PqSealRouteId;
}

/** The options of one call: `params` is required exactly when the path has parameters. */
type ApiCallOptions<K extends ApiOperationKey> = CallParts<K>
    & (Operation<K>['params'] extends NoParams ? { params?: NoParams } : { params: Operation<K>['params'] });

/** The options argument, optional when the path has no parameters. */
type OptionsArg<K extends ApiOperationKey> = Operation<K>['params'] extends NoParams
    ? [options?: ApiCallOptions<K>]
    : [options: ApiCallOptions<K>];

type PathValue = string | number | boolean;

function splitKey(key: string): { method: string; template: string } {
    const space = key.indexOf(' ');
    return { method: key.slice(0, space), template: key.slice(space + 1) };
}

function queryString(query: CallParts<ApiOperationKey>['query']): string {
    if (!query) return '';
    if (query instanceof URLSearchParams) return query.toString();
    const parts: string[] = [];
    for (const [k, v] of Object.entries(query as Record<string, unknown>)) {
        if (v === undefined || v === null) continue;
        parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
    return parts.join('&');
}

/**
 * The URL of an operation: API_BASE, the path with each `{name}` replaced by its
 * encodeURIComponent'd value, and the query (undefined and null values left out).
 */
export function apiUrl<K extends ApiOperationKey>(key: K, ...[options]: OptionsArg<K>): string {
    const { template } = splitKey(key);
    const params = (options?.params ?? {}) as Record<string, PathValue>;
    const path = template.replace(/\{([^}]+)\}/g, (_m, name: string) => {
        if (!(name in params)) throw new Error(`apiUrl: ${key} needs the path parameter "${name}"`);
        return encodeURIComponent(String(params[name]));
    });
    const qs = queryString(options?.query);
    return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

/** The init a hand-written call sends: undefined for a bare GET, else method, headers and body. */
function initOf(method: string, options: CallParts<ApiOperationKey> | undefined): AuthFetchOptions | undefined {
    const extra = options?.init;
    const hasBody = options !== undefined && 'body' in options && options.body !== undefined;
    if (method === 'GET' && !extra && !hasBody) return undefined;
    const init: AuthFetchOptions = method === 'GET' ? { ...extra } : { method, ...extra };
    if (hasBody) {
        init.headers = { 'Content-Type': 'application/json', ...(extra?.headers as Record<string, string> | undefined) };
        init.body = JSON.stringify(options.body);
    }
    return init;
}

// The seal runs on authFetch, called as written so a test that swaps it reaches the sealed calls too.
const seal = createPqSeal((url, init) => (init === undefined ? authFetch(url) : authFetch(url, init)));

/**
 * One exchange on a sealed route by its URL, for a call outside the typed operations: the
 * status and the parsed body, opened. Does not throw on a non-2xx.
 */
export function sealedRequest(routeId: PqSealRouteId, method: string, url: string, body: unknown): Promise<SealedAnswer> {
    return seal.sealedRequest(routeId, method, url, body);
}

async function send<K extends ApiOperationKey>(check: boolean, key: K, args: OptionsArg<K>): Promise<Response> {
    const url = apiUrl(key, ...args);
    const { method } = splitKey(key);
    const options = args[0] as CallParts<ApiOperationKey> | undefined;
    if (options?.sealed !== undefined) {
        // The seal writes the method and the body itself; headers and a signal pass through.
        const { body: _unsealedBody, ...extra } = options.init ?? {};
        const res = await seal.sealedFetch(options.sealed, method, url, options.body, extra);
        return check ? checked(res) : res;
    }
    const transport = check ? mutate : authFetch;
    const init = initOf(method, options);
    return init === undefined ? transport(url) : transport(url, init);
}

/** The checked request (mutate): the Response on a 2xx, a RefusedError on anything else. */
export function apiRequest<K extends ApiOperationKey>(key: K, ...args: OptionsArg<K>): Promise<Response> {
    return send(true, key, args);
}

/** The unchecked request (authFetch): the Response whatever its status; the caller reads `res.ok`. */
export function apiFetch<K extends ApiOperationKey>(key: K, ...args: OptionsArg<K>): Promise<Response> {
    return send(false, key, args);
}

/** The checked request's parsed JSON body, as the type the caller declares. */
export async function apiJson<K extends ApiOperationKey, T = unknown>(key: K, ...args: OptionsArg<K>): Promise<T> {
    const res = await send(true, key, args);
    return (await res.json()) as T;
}
