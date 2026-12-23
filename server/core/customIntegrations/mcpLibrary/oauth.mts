/**
 * Per-person authorisation for selected remote services. Only reviewed
 * addresses are used for discovery, token exchange and refresh. No client
 * secret, dynamic client registration or automatic permission escalation.
 *
 * MCP 2026-07-28, RFC 9728, RFC 8414, RFC 8707, RFC 9207 and PKCE S256.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import {
    discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata,
    exchangeAuthorization, extractWWWAuthenticateParams, refreshAuthorization, startAuthorization, validateAuthorizationResponseIssuer,
    type AuthorizationServerMetadata, type OAuthTokens,
} from '@modelcontextprotocol/client';
import { REMOTE_CATALOG, isZenvoicesUrl, type RemoteEntry } from '../../../shared/mcp/catalog.mts';
import { pinnedFetch } from '../mcpTransport.mts';

const nodeRequire = createRequire(import.meta.url);
const { getPublicBaseUrl } = nodeRequire('../../../utils/publicUrl.js') as typeof import('../../../utils/publicUrl.js');
const { isBlockedHost } = nodeRequire('../../http/ssrfGuard.js') as typeof import('../../http/ssrfGuard.js');
const { HttpError } = nodeRequire('../../http/errors.js') as typeof import('../../http/errors.js');
const TTL_MS = 10 * 60_000;
const REQUEST_MS = 10_000;
const random = () => randomBytes(32).toString('base64url');

interface Profile {
    scope?: string;
    authorize?: string;
    token?: string;
    rootResource?: boolean;
    issuerSlash?: boolean;
    defaultPort?: boolean;
    noRefresh?: boolean;
}

// Each provider issues for this exact resource at a pinned issuer. Extensions to
// this table must be checked against both of the vendor's well-known documents.
const profiles = new Map<string, Profile>([
    ['zenvoices', { authorize: '/connect/authorize', token: '/connect/token', issuerSlash: true, scope: 'zenvoices.mcp offline_access' }],
    ['notion_cloud', { scope: 'default' }],
    ['clickup', { scope: 'read', authorize: '/oauth/authorize', token: '/oauth/token', noRefresh: true }],
    ['canva', { scope: 'profile:read design:meta:read design:content:read folder:read' }],
    ['amplitude', { scope: 'all:read' }],
    ['amplitude_eu', { scope: 'all:read' }],
    ['deepl', { authorize: '/.idp/auth', token: '/.idp/token', rootResource: true, issuerSlash: true }],
    ['klaviyo', {}],
    ['lucid', { authorize: '/oauth/authorize', token: '/oauth/token' }],
    ['monday_cloud', { authorize: '/oauth2/authorize', token: '/oauth_ms/oauth/token', defaultPort: true }],
]);

export interface Identity {
    userId: string;
    orgId: string;
    catalogId: string;
    /** Only for a catalogue service with an organisation-specific URL. */
    endpoint?: string;
    // null while an admin is installing. A member must name the exact installation.
    serverId: string | null;
}

export interface Account {
    token: string;
    refresh?: string;
    expiresAt: number | null;
    resource: string;
    issuer: string;
    clientId: string;
    scope?: string;
}

interface Challenge {
    state: string;
    verifier: string;
    issuer: string;
    requireIssuer: boolean;
    clientId: string;
    redirectUri: string;
}

export interface SignIn extends Identity {
    flowId: string;
    createdAt: number;
    language: 'nl' | 'en';
    challenge?: Challenge;
    account?: Account;
}

interface Callback {
    state?: unknown;
    iss?: unknown;
    error?: unknown;
    code?: unknown;
}

export function publicOrigin(): string | null {
    const value = getPublicBaseUrl();
    if (!value) return null;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
        if (!url.hostname.includes('.') || url.hostname.endsWith('.local') || isBlockedHost(url.hostname)) return null;
        return url.origin;
    } catch { return null; }
}

export function signInEntry(id: string) {
    return REMOTE_CATALOG.find(e => e.id === id && e.auth.signIn && !e.selfHosted && profiles.has(id));
}

/** Public client metadata. No value is taken from a request host, account or redirect. */
export function metadataDocument(id: string) {
    const origin = publicOrigin();
    const profile = profiles.get(id);
    if (!origin || !profile || !signInEntry(id)) return null;
    if (profile.defaultPort && new URL(origin).port) return null;
    const base = origin + '/api/mcp-library/';
    return {
        client_id: base + 'oauth/' + id + '/client.json',
        client_name: 'Bee Flow',
        client_uri: origin + '/',
        redirect_uris: [base + 'org/oauth/' + id + '/callback', base + 'me/oauth/' + id + '/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: profile.noRefresh ? ['authorization_code'] : ['authorization_code', 'refresh_token'],
        response_types: ['code'],
    };
}

export function accountEntry(id: string, endpoint?: string) {
    const entry = signInEntry(id);
    if (!entry?.organizationUrl) return entry;
    if (!endpoint || !isZenvoicesUrl(endpoint)) return undefined;
    return { ...entry, url: endpoint };
}

function settings(id: string, endpoint?: string) {
    const document = metadataDocument(id);
    const entry = accountEntry(id, endpoint);
    const profile = profiles.get(id);
    if (!document || !entry || !profile) throw new HttpError(409, 'sign_in_unavailable', 'Sign-in is unavailable.');
    const { origin, pathname } = new URL(entry.url);
    const issuer = entry.auth.signInIssuer || origin + (profile.issuerSlash ? '/' : '');
    const authority = new URL(issuer);
    const resourceInfo = new URL('/.well-known/oauth-protected-resource' + (profile.rootResource ? '' : pathname), origin);
    const providerInfo = new URL('/.well-known/oauth-authorization-server' + authority.pathname.replace(/\/$/, ''), authority);
    const authorize = authority.origin + (profile.authorize || '/authorize');
    const token = authority.origin + (profile.token || '/token');
    return { document, issuer, entry, profile, resourceInfo, providerInfo, authorize, token };
}

type Settings = ReturnType<typeof settings>;

function supported(meta: AuthorizationServerMetadata | undefined, target: Settings): meta is AuthorizationServerMetadata {
    return !!meta && meta.issuer === target.issuer && meta.authorization_endpoint === target.authorize
        && meta.token_endpoint === target.token
        && meta.client_id_metadata_document_supported === true
        && !!meta.response_types_supported.includes('code')
        && !!meta.code_challenge_methods_supported?.includes('S256')
        && !!meta.token_endpoint_auth_methods_supported?.includes('none');
}

// Organisation endpoints can advertise a path-specific metadata document
// with their 401 challenge. No credentials accompany this request, and the
// challenge can never change the origin, OAuth issuer or token endpoint.
async function resourceLocation(target: Settings, deadline: AbortSignal) {
    if (!target.entry.organizationUrl) return target.resourceInfo;
    const endpoint = new URL(target.entry.url);
    const res = await pinnedFetch(endpoint, deadline)(endpoint, { method: 'GET', headers: { Accept: 'text/event-stream' } });
    await res.body?.cancel();
    const advertised = res.status === 401 ? extractWWWAuthenticateParams(res).resourceMetadataUrl : undefined;
    if (!advertised) return target.resourceInfo;
    const marker = '/.well-known/oauth-protected-resource';
    const paths = [marker, target.resourceInfo.pathname, endpoint.pathname.replace(/\/$/, '') + marker];
    if (advertised.origin !== endpoint.origin || advertised.username || advertised.password
        || advertised.href.includes('?') || advertised.href.includes('#')
        || !paths.includes(advertised.pathname)) {
        throw new Error('Unrecognised resource metadata address.');
    }
    return advertised;
}

async function discover(target: Settings) {
    const { issuer, entry, profile, providerInfo } = target;
    const deadline = AbortSignal.timeout(REQUEST_MS);
    const resourceInfo = await resourceLocation(target, deadline);
    const [resource, provider] = await Promise.all([
        discoverOAuthProtectedResourceMetadata(entry.url, { resourceMetadataUrl: resourceInfo }, pinnedFetch(resourceInfo, deadline)),
        discoverAuthorizationServerMetadata(issuer, { fetchFn: pinnedFetch(providerInfo, deadline) }),
    ]);
    if (resource.resource !== entry.url || !resource.authorization_servers?.includes(issuer) || !supported(provider, target)) {
        throw new Error('Unrecognised authorisation service.');
    }
    const required = profile.scope?.split(' ') || [];
    if (required.some(s => s === 'offline_access'
        ? !provider.scopes_supported?.includes(s)
        : !(resource.scopes_supported ?? (entry.organizationUrl ? provider.scopes_supported : undefined))?.includes(s))) throw new Error('Permissions have changed.');
    return provider;
}

/** Start a flow in the signed-in session. Only the URL and random flow id
 * leave the server. The verifier is sealed by auth/sessionSeal.js. */
export async function begin(who: Identity, locale: string) {
    const target = settings(who.catalogId, who.endpoint);
    const { issuer, profile, document, entry } = target;
    const redirectUri = document.redirect_uris[who.serverId ? 1 : 0];
    try {
        const metadata = await discover(target);
        const state = random();
        const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
            metadata, state, resource: entry.url, clientInformation: { client_id: document.client_id },
            redirectUrl: redirectUri, scope: profile.scope,
        });
        const attempt: SignIn = {
            ...who, language: locale.startsWith('nl') ? 'nl' : 'en', createdAt: Date.now(), flowId: random(),
            challenge: { state, verifier: codeVerifier, issuer, clientId: document.client_id, redirectUri,
                requireIssuer: metadata.authorization_response_iss_parameter_supported === true },
        };
        return { attempt, url: authorizationUrl.href };
    } catch {
        throw new HttpError(422, 'sign_in_provider', 'The provider could not confirm the sign-in details.');
    }
}

export function matches(attempt: SignIn | undefined, who: Identity): attempt is SignIn {
    return !!attempt && attempt.userId === who.userId && attempt.orgId === who.orgId
        && attempt.endpoint === who.endpoint && attempt.catalogId === who.catalogId && attempt.serverId === who.serverId && recent(attempt);
}

function recent(attempt: SignIn) {
    const elapsed = Date.now() - attempt.createdAt;
    return elapsed >= 0 && elapsed < TTL_MS;
}

export function status(attempt: SignIn | undefined, userId: string) {
    if (!attempt || attempt.userId !== userId || !recent(attempt)) return { state: 'expired' };
    const state = attempt.account ? 'approved' : attempt.challenge ? 'waiting' : 'failed';
    return { state, flowId: attempt.flowId };
}

function same(value: unknown, expected: string) {
    if (typeof value !== 'string' || value.length !== expected.length) return false;
    const bytes = Buffer.from(value);
    return bytes.length === Buffer.byteLength(expected) && timingSafeEqual(bytes, Buffer.from(expected));
}

export function validState(attempt: SignIn, state: unknown) {
    return !!attempt.challenge && recent(attempt) && same(state, attempt.challenge.state);
}

/** Rebuild the token request exclusively from the reviewed catalogue. A
 * changed public origin or a different resource requires a new sign-in. */
function tokenOptions(target: Settings, requireIssuer = false) {
    const metadata: AuthorizationServerMetadata = {
        issuer: target.issuer, token_endpoint: target.token, authorization_endpoint: target.authorize,
        response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: requireIssuer,
        token_endpoint_auth_methods_supported: ['none'],
    };
    return {
        metadata, resource: target.entry.url, clientInformation: { client_id: target.document.client_id },
        fetchFn: pinnedFetch(new URL(target.token), AbortSignal.timeout(REQUEST_MS)),
    };
}

function validateAccess(token: string) {
    if (!token || token.length > 16_384 || /[^\x21-\x7e]/u.test(token)) throw new Error('Invalid access token.');
}

function validateScope(scope: string | undefined, requested?: string) {
    if (!requested || !scope) return;
    const allowed = new Set(requested.split(' '));
    if (scope.split(' ').some(item => !allowed.has(item))) throw new Error('Unrequested permission.');
}

function accountFrom(tokens: OAuthTokens, target: Settings, prior?: Account): Account {
    if (tokens.token_type.toLowerCase() !== 'bearer') throw new Error('Unexpected token type.');
    validateAccess(tokens.access_token);
    const { entry, profile, issuer, document } = target;
    const scope = tokens.scope ?? prior?.scope ?? profile.scope;
    validateScope(scope, profile.scope);
    if (prior) validateScope(scope, prior.scope);
    const lifetime = tokens.expires_in;
    if (lifetime !== undefined && (!Number.isSafeInteger(lifetime * 1000) || lifetime <= 0)) throw new Error('Expired token.');
    const refresh = profile.noRefresh ? undefined : tokens.refresh_token || prior?.refresh;
    if (refresh) validateAccess(refresh);
    return {
        token: tokens.access_token, refresh, scope, issuer, clientId: document.client_id,
        resource: entry.url, expiresAt: lifetime === undefined ? null : Date.now() + lifetime * 1000,
    };
}

/** Consume the challenge before awaiting the token endpoint. A failed
 * exchange leaves no code, provider error or credential in the result. */
export async function complete(attempt: SignIn, who: Identity, query: Callback): Promise<boolean> {
    if (!matches(attempt, who) || !validState(attempt, query.state) || !attempt.challenge) return false;
    const { challenge } = attempt;
    delete attempt.challenge;
    try {
        const target = settings(who.catalogId, who.endpoint);
        if (challenge.clientId !== target.document.client_id || challenge.issuer !== target.issuer) return false;
        if (query.iss !== undefined && typeof query.iss !== 'string') return false;
        const iss = query.iss as string | undefined;
        validateAuthorizationResponseIssuer({ iss, expectedIssuer: challenge.issuer, issParameterSupported: challenge.requireIssuer });
        if (query.error !== undefined || typeof query.code !== 'string' || !query.code || query.code.length > 8192) return false;
        const tokens = await exchangeAuthorization(target.issuer, {
            ...tokenOptions(target, challenge.requireIssuer), iss, authorizationCode: query.code,
            codeVerifier: challenge.verifier, redirectUri: challenge.redirectUri,
        });
        attempt.account = accountFrom(tokens, target);
        return true;
    } catch { return false; }
}

export function approved(attempt: SignIn | undefined, who: Identity, flowId: string): Account {
    if (!matches(attempt, who) || !attempt.account || !same(flowId, attempt.flowId)) {
        throw new HttpError(409, 'sign_in_required', 'Sign in again before continuing.');
    }
    const target = settings(who.catalogId, who.endpoint);
    assertBound(attempt.account, target.entry);
    return attempt.account;
}

export function assertBound(account: Account, entry: RemoteEntry) {
    const target = settings(entry.id, entry.url);
    if (account.resource !== entry.url || account.issuer !== target.issuer || account.clientId !== target.document.client_id) {
        throw new HttpError(409, 'sign_in_required', 'Sign in to this service again.');
    }
    validateAccess(account.token);
    validateScope(account.scope, target.profile.scope);
}

export function needsRefresh(account: Account) {
    return account.expiresAt !== null && account.expiresAt <= Date.now() + (account.refresh ? 60_000 : 0);
}

export async function freshAccount(account: Account, entry: RemoteEntry): Promise<Account> {
    assertBound(account, entry);
    if (!needsRefresh(account)) return account;
    if (!account.refresh) throw new HttpError(409, 'sign_in_required', 'Sign in again.');
    try {
        const target = settings(entry.id, entry.url);
        const tokens = await refreshAuthorization(target.issuer, { ...tokenOptions(target), refreshToken: account.refresh });
        return accountFrom(tokens, target, account);
    } catch {
        throw new HttpError(409, 'sign_in_required', 'Sign in again.');
    }
}
