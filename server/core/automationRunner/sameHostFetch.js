// @typecheck strict
'use strict';

const MAX_AUTH_REDIRECTS = 5;

/** @param {URL} first @param {URL} next @param {boolean} sameOrigin */
function checkRedirect(first, next, sameOrigin) {
    if (sameOrigin && (next.origin !== first.origin || next.username || next.password)) {
        throw Object.assign(new Error('http_request: a paginated request cannot redirect to a different origin.'), { retryable: false });
    }
    if (next.hostname.toLowerCase() !== first.hostname.toLowerCase() || (next.protocol !== 'http:' && next.protocol !== 'https:')) {
        throw new Error('http_request: the server redirected to another host; the stored credential is not sent there. Use the final URL in the step instead.');
    }
}

/**
 * fetch() for a request that carries an injected credential: redirects are
 * followed by hand and only while they stay on the original host. A hop to
 * another host throws instead of carrying the credential along.
 * @template {{ status: number, headers: { get(name: string): string | null } }} R
 * @param {(url: string | URL, init: RequestInit) => Promise<R>} fetchImpl
 * @param {string | URL} url
 * @param {RequestInit} [init]
 * @param {boolean} [sameOrigin] Continuations never change scheme or port.
 * @returns {Promise<R>}
 */
async function fetchFollowingSameHost(fetchImpl, url, init, sameOrigin = false) {
    const first = new URL(url);
    let current = url;
    /** @type {RequestInit} */
    let req = { ...init, redirect: 'manual' };
    for (let hop = 0; hop <= MAX_AUTH_REDIRECTS; hop += 1) {
        const r = await fetchImpl(current, req);
        const location = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
        if (!location) return r;
        const next = new URL(location, current);
        checkRedirect(first, next, sameOrigin);
        current = next.href;
        if (r.status !== 307 && r.status !== 308 && req.method !== 'GET' && req.method !== 'HEAD') {
            req = { ...req, method: 'GET', body: undefined };
        }
    }
    throw new Error('http_request: too many redirects.');
}

module.exports = { fetchFollowingSameHost };
