// @typecheck strict
/** The web client sends an id. Treat all other claims about that id as untrusted. */
const { REMOTE_CATALOG, CATEGORIES, isZenvoicesUrl } = require('../../../shared/mcp/catalog.mts');
const { appEvidence } = require('../../../shared/mcp/apps.mts');

const BY_ID = new Map(REMOTE_CATALOG.map(e => [e.id, e]));

/**
 * @param {string} id
 */
function getCatalogEntry(id) {
    return (typeof id === 'string' && BY_ID.get(id)) || null;
}

/** Hosts of the OFFICIAL (non-self-hosted) endpoints, lower-cased. */
function officialHosts() {
    return new Set(REMOTE_CATALOG.filter(e => !e.selfHosted).map(e => new URL(e.url).hostname));
}

/** Expose key instructions, never request-header templates. */
function publicCatalog() {
    return REMOTE_CATALOG.map(e => ({
        id: e.id,
        name: e.name,
        description: e.description,
        category: e.category,
        appSupport: appEvidence(e.id) || null,
        url: e.url,
        selfHosted: !!e.selfHosted,
        ...(e.organizationUrl && { organizationUrl: true }),
        host: (() => { try { return new URL(e.url).hostname; } catch (_) { return null; } })(),
        authStyle: e.auth.style,
        ...(e.auth.signIn && { signIn: true, signInAvailable: !!require('./oauth.mts').metadataDocument(e.id) }),
        credential: e.auth.credential
            ? { key: e.auth.credential.key, label: e.auth.credential.label, help: e.auth.credential.help || null, helpUrl: e.auth.credential.helpUrl || null }
            : null,
        homepage: e.homepage || null,
        docsUrl: e.docsUrl || null,
        repository: e.repository || null,
        safetyNote: e.safetyNote || null,
    }));
}

module.exports = { isZenvoicesUrl, REMOTE_CATALOG, CATEGORIES, getCatalogEntry, officialHosts, publicCatalog };
