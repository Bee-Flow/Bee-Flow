// @typecheck strict
/**
 * Service Authentication Helper
 *
 * Headers with X-API-Key for outgoing service-to-service calls:
 *
 *   getServiceHeaders()   the search service (SEARCH_SERVICE_URL: this server's
 *                         own /api/search, or a remote one). Sends SEARCH_API_KEY,
 *                         and SERVICES_API_KEY while SEARCH_API_KEY is not set:
 *                         the search route accepts that one during the crypto
 *                         transition window only (routes/search.js).
 *   getSidecarHeaders()   the sidecars that share SERVICES_API_KEY (the GPU
 *                         reranker, core/kb/localRerank.js).
 *
 * The search service has its own key because its routes act on whatever
 * tenant and knowledge-base ids a caller names; a sidecar holding the shared
 * key should not be able to search every knowledge base.
 *
 * When no key is set (e.g. localhost direct access), calls go without one.
 */

const SERVICES_API_KEY = process.env.SERVICES_API_KEY || '';

/** @typedef {Record<string, string | undefined>} Env */

/**
 * @param {string} key
 * @param {Record<string, string>} extraHeaders
 * @returns {Record<string, string>}
 */
function withKey(key, extraHeaders) {
    /** @type {Record<string, string>} */
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (key) headers['X-API-Key'] = key;
    return headers;
}

/**
 * The key a call to the search service carries ('' when none is set).
 * @param {Env} [env]
 */
function searchServiceKey(env = process.env) {
    return env.SEARCH_API_KEY || env.SERVICES_API_KEY || '';
}

/**
 * Headers for a call to the search service.
 * @param {Record<string, string>} [extraHeaders={}] - Additional headers to merge
 * @param {Env} [env]
 * @returns {Record<string, string>} Headers object with Content-Type and optional API key
 */
function getServiceHeaders(extraHeaders = {}, env = process.env) {
    return withKey(searchServiceKey(env), extraHeaders);
}

/**
 * Headers for a call to a sidecar that shares SERVICES_API_KEY.
 * @param {Record<string, string>} [extraHeaders={}]
 * @param {Env} [env]
 * @returns {Record<string, string>}
 */
function getSidecarHeaders(extraHeaders = {}, env = process.env) {
    return withKey(env.SERVICES_API_KEY || '', extraHeaders);
}

module.exports = { getServiceHeaders, getSidecarHeaders, searchServiceKey, SERVICES_API_KEY };
