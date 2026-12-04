// @typecheck strict
'use strict';

/* global document, window, location */

/**
 * The rules every page the chat opens in the shared browser runs under: the
 * browse agent (browse_web) and the web screenshot (web_screenshot) alike.
 *
 *   normalizeAllowedHosts(list)               bare lower-case host names, or null for "no allowlist"
 *   hostAllowed(hostname, hosts)              a listed host and its subdomains, never a substring
 *   screenContextRequests(context, { allowedHosts })
 *        every request of the context (navigation, redirect hop, subresource,
 *        iframe) must be http(s) to a public host: by the URL text AND by what
 *        the name resolves to (the sidecar resolves on its own). With an
 *        allowlist, NAVIGATION is confined to it as well; subresources (a page's
 *        own CDN) stay free. The SSRF screen comes first: an allowlist never widens it.
 *   keepInOneTab(context)                     links with a target and window.open
 *        load in the same tab, so the page the caller holds is the page the
 *        person meant to open
 *   settlePage(page, { idleMs })              best effort: network idle, then the web fonts
 */

const { bestEffort } = require('../../utils/bestEffort');

/**
 * @param {unknown} list
 * @returns {string[] | null}
 */
function normalizeAllowedHosts(list) {
    if (!Array.isArray(list)) return null;
    const hosts = list
        .map((h) => {
            let host = String(h || '').trim().toLowerCase();
            if (host.startsWith('https://')) host = host.slice(8);
            else if (host.startsWith('http://')) host = host.slice(7);
            const cut = [host.indexOf('/'), host.indexOf(':')].filter((i) => i >= 0);
            return cut.length ? host.slice(0, Math.min(...cut)) : host;
        })
        .filter(Boolean);
    return hosts.length ? hosts : null;
}

/**
 * @param {unknown} hostname
 * @param {string[]} hosts
 */
function hostAllowed(hostname, hosts) {
    const h = String(hostname || '').toLowerCase();
    return hosts.some((allowed) => h === allowed || h.endsWith(`.${allowed}`));
}

/**
 * @typedef {{ url(): string, isNavigationRequest(): boolean }} GuardedRequest
 * @typedef {{ request(): GuardedRequest, abort(reason?: string): Promise<void> | void, continue(): Promise<void> | void }} GuardedRoute
 * @typedef {{ route(pattern: string, handler: (route: GuardedRoute) => Promise<unknown>): Promise<unknown>,
 *   addInitScript?: (script: () => void) => Promise<unknown> }} GuardedContext
 */

/**
 * The verdict for one request of the context.
 * @param {GuardedRequest} request
 * @param {{ hosts: string[] | null, hostIsPublic: (host: string) => Promise<boolean> }} rules
 * @returns {Promise<boolean>}
 */
async function requestPermitted(request, { hosts, hostIsPublic }) {
    const { isPrivateHostname, isPrivateIp } = require('../../utils/ssrfGuard');
    if (!URL.canParse(request.url())) return false;
    const u = new URL(request.url());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (isPrivateHostname(u.hostname) || isPrivateIp(u.hostname)) return false;
    if (hosts && request.isNavigationRequest() && !hostAllowed(u.hostname, hosts)) return false;
    return hostIsPublic(u.hostname);
}

/**
 * Route every request of `context` through the SSRF screen (and the allowlist).
 * @param {GuardedContext} context
 * @param {{ allowedHosts?: string[] | null }} [opts]  already normalised, or null
 */
async function screenContextRequests(context, { allowedHosts = null } = {}) {
    const hostIsPublic = require('../http/browserRouteGuard').makeResolvedHostScreen();
    const rules = { hosts: allowedHosts, hostIsPublic };
    await context.route('**/*', async (route) => (
        await requestPermitted(route.request(), rules) ? route.continue() : route.abort('blockedbyclient')
    ));
}

/**
 * Runs in every page of the context before its own scripts (Playwright
 * serialises it): no closure, no imports.
 */
function sameTabInitScript() {
    /** @param {unknown} u */
    const openHere = (u) => {
        // A blocked address is not refused here: the route screen answers its request.
        if (u && URL.canParse(String(u), location.href)) location.href = new URL(String(u), location.href).href;
        return null;
    };
    window.open = /** @type {typeof window.open} */ (/** @type {unknown} */ (openHere));
    document.addEventListener('click', (e) => {
        const target = /** @type {Element | null} */ (e.target);
        const a = target && typeof target.closest === 'function' ? target.closest('a[target]') : null;
        if (a && a.getAttribute('target') !== '_self') a.setAttribute('target', '_self');
    }, true);
}

/**
 * Links that would open a new tab, and window.open, load in the current tab.
 * @param {GuardedContext} context
 */
async function keepInOneTab(context) {
    if (typeof context.addInitScript !== 'function') return;
    await context.addInitScript(sameTabInitScript);
}

/**
 * @typedef {{ waitForLoadState(state: 'networkidle', opts: { timeout: number }): Promise<void>,
 *   evaluate<R>(fn: () => R | Promise<R>): Promise<R> }} SettlingPage
 */

/**
 * Wait, best effort, until the page stopped loading and its fonts are in:
 * many sites never go fully idle (analytics beacons, chat widgets), so a
 * time-out here is no failure.
 * @param {SettlingPage} page
 * @param {{ idleMs?: number }} [opts]
 */
async function settlePage(page, { idleMs = 6000 } = {}) {
    await page.waitForLoadState('networkidle', { timeout: idleMs }).catch((e) => bestEffort('core/browser/pageGuard:idle', e));
    await page.evaluate(() => Promise.race([
        document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true),
        new Promise((resolve) => { setTimeout(() => resolve(false), 1500); }),
    ])).catch((e) => bestEffort('core/browser/pageGuard:fonts', e));
}

module.exports = {
    normalizeAllowedHosts,
    hostAllowed,
    screenContextRequests,
    keepInOneTab,
    settlePage,
    _internals: { requestPermitted, sameTabInitScript },
};
