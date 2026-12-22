// @typecheck strict
const { domainToASCII } = require('node:url');
const { getDomain } = require('tldts');
const { badRequest } = require('../core/http/errors');
const { resolveRegexCollections } = require('../core/privacy/regexCollections.mts');

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * An internal host exempts its subdomains under the same port too. Reject
 * shared suffixes, URLs and ambiguous partial names before they can become
 * a policy. Keep the port if set, as provider classification compares URL.host.
 * @param {string} value
 */
function validModelHost(value) {
    const [hostname, port, ...other] = value.split(':');
    if (other.length || hostname.length > 253 || !hostname.includes('.')) return false;
    if (port !== undefined && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return false;
    if (!hostname.split('.').every(label => LABEL.test(label))) return false;
    if (domainToASCII(hostname) !== hostname) return false;
    return !!getDomain(hostname, { allowPrivateDomains: true, extractHostname: false });
}

/** @param {string[]} raw */
function checkedModelHosts(raw) {
    const result = new Set();
    for (const host of raw) {
        const name = host.trim().toLowerCase();
        if (!validModelHost(name)) {
            const message = 'Enter a full model hostname, optionally with its port. Public suffixes, wildcards and URLs are not allowed.';
            throw badRequest('invalid_request', message, [{ path: 'body.dlpAllowlistedHosts', message }]);
        }
        result.add(name);
    }
    return [...result];
}

/**
 * The editor must never receive the library's patterns, credentials or notes.
 * @param {import('../core/privacy/shieldPolicyTypes.mts').ShieldDefaults | null} ai
 * @returns {Array<{id: string, name: string}>}
 */
function collectionOptions(ai) {
    const collections = ai?.regexGuardrails?.collections;
    if (!Array.isArray(collections)) return [];
    return collections.flatMap(c => typeof c?.id === 'string' && c.id
        ? [{ id: c.id, name: typeof c.name === 'string' && c.name.trim() ? c.name : c.id }] : []);
}

/**
 * Validate new selections and revalidate the saved draft against the current
 * library on activation. An unchanged broken reference must not prevent a pause.
 * @param {string[] | undefined} ids
 * @param {{ getConfig(key: string): Promise<any>, getConfigFresh?(key: string): Promise<any> }} store
 */
async function checkCollections(ids, store) {
    if (!ids?.length) return;
    const ai = await (typeof store.getConfigFresh === 'function' ? store.getConfigFresh('ai') : store.getConfig('ai'));
    const { stalenessWarnings } = resolveRegexCollections(ids, ai?.regexGuardrails);
    if (!stalenessWarnings.length) return;
    const message = 'Review the selected pattern collections. A collection or rule is missing or invalid.';
    throw badRequest('invalid_request', message, [{ path: 'body.collectionIds', message }]);
}

module.exports = { collectionOptions, checkedModelHosts, checkCollections };
