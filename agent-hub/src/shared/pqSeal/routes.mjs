// @typecheck strict
/**
 * Transport seal: the routes whose request and answer are sealed, by their route id.
 *
 * A route id is a stable name for one endpoint, shared by the server (which mounts the seal on
 * the route under this id) and the clients (which seal a call under it). It is part of the key
 * derivation and of the authenticated data, so a sealed body only opens on the route it was made
 * for. It is deliberately not the URL: a proxy in front of the server may rewrite the path.
 *
 * `method` and `path` say which endpoint carries the id (the path as the server mounts it); they
 * are documentation and a checklist for the tests, never an input of the seal.
 *
 * Adding a route: one line here, `npm run gen:shared`, the seal on the server route, and
 * `sealed: '<id>'` on the client call.
 */

/** @typedef {{ method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string }} PqSealRoute */

export const PQ_SEAL_ROUTES = Object.freeze({
    'auth.admin-login': { method: 'POST', path: '/auth/admin-login' },
    'auth.signup': { method: 'POST', path: '/auth/signup' },
    'auth.setup': { method: 'POST', path: '/auth/setup' },
    'auth.change-password': { method: 'POST', path: '/auth/change-password' },
    'auth.reset-password': { method: 'POST', path: '/auth/reset-password' },
    'auth.password-signin': { method: 'PUT', path: '/auth/password-signin' },
    'auth.sso-encryption-setup': { method: 'POST', path: '/auth/sso-encryption-setup' },
    'auth.sso-encryption-unlock': { method: 'POST', path: '/auth/sso-encryption-unlock' },
    'auth.sso-change-pin': { method: 'POST', path: '/auth/sso-change-pin' },
    'auth.sso-recovery': { method: 'POST', path: '/auth/sso-recovery' },
    // The second step of a sign-in: its answer is the sign-in's answer (a new account's recovery key included).
    'auth.mfa-verify-login': { method: 'POST', path: '/auth/mfa/verify-login' },
    'auth.mfa-security-key-verify-login': { method: 'POST', path: '/auth/mfa/security-key/verify-login' },
    // Second-factor enrolment: the authenticator secret and the recovery codes, each shown once.
    'auth.mfa-setup': { method: 'POST', path: '/auth/mfa/setup' },
    'auth.mfa-enable': { method: 'POST', path: '/auth/mfa/enable' },
    'auth.mfa-recovery-codes': { method: 'POST', path: '/auth/mfa/recovery-codes/regenerate' },
    'auth.security-key-register': { method: 'POST', path: '/auth/mfa/security-keys/registration/verify' },
    // An administrator creating an account or changing one: the body may carry a password.
    'auth.user-create': { method: 'POST', path: '/auth/users' },
    'auth.user-update': { method: 'PUT', path: '/auth/users/:id' },
    // The desktop client handing a Nextcloud app password to the server.
    'auth.save-app-password': { method: 'POST', path: '/auth/save-app-password' },
    'opaque.register.start': { method: 'POST', path: '/auth/opaque/v2/register/start' },
    'opaque.register.finish': { method: 'POST', path: '/auth/opaque/v2/register/finish' },
    'opaque.login.start': { method: 'POST', path: '/auth/opaque/v2/login/start' },
    'opaque.login.finish': { method: 'POST', path: '/auth/opaque/v2/login/finish' },
    'opaque.pin.register.start': { method: 'POST', path: '/auth/opaque/v2/pin/register/start' },
    'opaque.pin.register.finish': { method: 'POST', path: '/auth/opaque/v2/pin/register/finish' },
    'opaque.pin.login.start': { method: 'POST', path: '/auth/opaque/v2/pin/login/start' },
    'opaque.pin.login.finish': { method: 'POST', path: '/auth/opaque/v2/pin/login/finish' },
});

/** @typedef {keyof typeof PQ_SEAL_ROUTES} PqSealRouteId */

/** Every route id, in the order of the list. */
export const PQ_SEAL_ROUTE_IDS = /** @type {PqSealRouteId[]} */ (Object.keys(PQ_SEAL_ROUTES));

/** What a route id looks like: lower-case words joined by dots and dashes, never a `|`. */
export const ROUTE_ID_SHAPE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

const WORD_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * The same shape as ROUTE_ID_SHAPE, checked character by character (no pattern runs on text a
 * request brought): at most 64 characters, words of [a-z0-9] joined by single dots or dashes.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isRouteIdShape(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
    let previousWasSeparator = true;
    for (const ch of value) {
        const separator = ch === '.' || ch === '-';
        if (separator ? previousWasSeparator : !WORD_CHARS.includes(ch)) return false;
        previousWasSeparator = separator;
    }
    return !previousWasSeparator;
}

/**
 * Is this a route id of the list?
 * @param {unknown} id
 * @returns {id is PqSealRouteId}
 */
export function isPqSealRouteId(id) {
    return typeof id === 'string' && Object.hasOwn(PQ_SEAL_ROUTES, id);
}
