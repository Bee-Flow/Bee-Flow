// @typecheck strict
'use strict';

/* global document, window */

/**
 * A picture of one web page, rendered in the shared browser: no agent loop,
 * no model, one page view. What web_screenshot (integrations/webScreenshotTools.js)
 * shows in the chat.
 *
 *   captureUrlScreenshot({ url, viewport, fullPage, scrollTo })
 *     → { bytes, mimeType, width, height, viewport, fullPage, clipped, scrolledTo,
 *         finalUrl, title, httpStatus, consent }
 *     throws ScreenshotError (code + a message the model may read) for a page
 *     that cannot be photographed; a missing browser backend is passed on as is
 *     (browserProvider.isBackendUnavailable answers it).
 *
 * The page runs under the rules of ./pageGuard.js (no private or
 * internal address, links stay in this tab), its cookie banner is closed first
 * (./cookieConsent.js), a full-page picture scrolls the page once so
 * lazily loaded pictures are in, and is cut at MAX_FULL_PAGE_HEIGHT pixels.
 */

const { bestEffort } = require('../../utils/bestEffort');
const { screenContextRequests, keepInOneTab, settlePage } = require('./pageGuard');
const { dismissCookieBanners } = require('./cookieConsent');
const { featureModule } = require('../featureModules');

const NAV_TIMEOUT_MS = 25000;
const MAX_FULL_PAGE_HEIGHT = 12000;
const MAX_SCROLL_TO_LENGTH = 200;
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** @typedef {'desktop' | 'tablet' | 'mobile'} ViewportName */

/** @type {Readonly<Record<ViewportName, { width: number, height: number, mobile: boolean }>>} */
const VIEWPORTS = Object.freeze({
    desktop: { width: 1366, height: 900, mobile: false },
    tablet: { width: 834, height: 1112, mobile: true },
    mobile: { width: 390, height: 844, mobile: true },
});

class ScreenshotError extends Error {
    /** @param {string} code @param {string} message */
    constructor(code, message) {
        super(message);
        this.name = 'ScreenshotError';
        this.code = code;
    }
}

/**
 * The address to open, or a ScreenshotError for one that cannot be opened.
 * @param {unknown} raw
 * @returns {URL}
 */
function targetUrl(raw) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) throw new ScreenshotError('invalid_url', 'url is required.');
    /** @type {URL} */
    let parsed;
    try { parsed = new URL(text); } catch (_) { throw new ScreenshotError('invalid_url', 'url is not a valid absolute URL.'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ScreenshotError('invalid_url', 'Only http and https pages can be photographed.');
    }
    return parsed;
}

/** @param {unknown} name @returns {ViewportName} */
function viewportName(name) {
    const v = String(name || 'desktop').toLowerCase();
    return v === 'mobile' || v === 'tablet' ? v : 'desktop';
}

/** @param {ViewportName} name */
function contextOptionsFor(name) {
    const vp = VIEWPORTS[name];
    return {
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
        ...(vp.mobile ? { userAgent: MOBILE_UA } : {}),
    };
}

/**
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').BrowserContext} Context
 */

/**
 * Open the page. A navigation that turns into a download (a PDF, a zip) or
 * that the screen refused becomes a ScreenshotError the model can act on.
 * @param {Page} page @param {URL} target
 * @returns {Promise<number | null>} the HTTP status of the page, when there was a response
 */
async function openPage(page, target) {
    try {
        const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        return response ? response.status() : null;
    } catch (err) {
        const message = String(/** @type {Error} */ (err)?.message || '');
        const lower = message.toLowerCase();
        if (lower.includes('download is starting')) {
            throw new ScreenshotError('download', 'This address is a file download (for example a PDF), not a web page, so there is nothing to photograph. Use browse_web to read a PDF.');
        }
        if (lower.includes('err_blocked_by_client')) {
            throw new ScreenshotError('blocked', 'Refused: this address is private or internal and cannot be opened.');
        }
        if (lower.includes('timeout')) {
            throw new ScreenshotError('timeout', `The page did not load within ${NAV_TIMEOUT_MS / 1000} seconds.`);
        }
        if (lower.includes('err_name_not_resolved')) {
            throw new ScreenshotError('not_found', 'This web address does not exist (its domain name could not be resolved).');
        }
        throw new ScreenshotError('navigation', `The page could not be opened: ${message.split('\n')[0].slice(0, 200) || 'network error'}.`);
    }
}

/**
 * Scroll down the page and back once, so pictures that load on sight are
 * loaded before a full-page picture is taken. Bounded by MAX_FULL_PAGE_HEIGHT.
 * @param {Page} page
 */
async function loadLazyContent(page) {
    await page.evaluate(async (maxHeight) => {
        const step = Math.max(300, Math.floor(window.innerHeight * 0.8));
        const end = Math.min(document.documentElement.scrollHeight, maxHeight);
        for (let y = 0; y < end; y += step) {
            window.scrollTo(0, y);
            await new Promise((resolve) => { setTimeout(resolve, 120); });
        }
        window.scrollTo(0, 0);
    }, MAX_FULL_PAGE_HEIGHT).catch((e) => bestEffort('core/browser/pageScreenshot:lazy', e));
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch((e) => bestEffort('core/browser/pageScreenshot:lazyIdle', e));
}

/**
 * Scroll the first visible element holding `text` into view.
 * @param {Page} page @param {string} text
 * @returns {Promise<boolean>} whether the text was found
 */
async function scrollToText(page, text) {
    try {
        const hit = page.getByText(text, { exact: false }).first();
        await hit.waitFor({ state: 'visible', timeout: 3000 });
        // The hit near the top of the picture, with a little room above it for
        // a heading or a fixed site header.
        await hit.evaluate((el) => {
            el.scrollIntoView({ block: 'start', inline: 'nearest' });
            window.scrollBy(0, -120);
        });
        await page.waitForTimeout(250);
        return true;
    } catch (err) {
        bestEffort('core/browser/pageScreenshot:scrollTo', err);
        return false;
    }
}

/**
 * @param {Page} page
 * @param {{ fullPage: boolean, width: number, height: number }} shape
 */
async function takePicture(page, { fullPage, width, height }) {
    const common = /** @type {const} */ ({ animations: 'disabled', caret: 'hide', timeout: 15000 });
    if (!fullPage) {
        const bytes = await page.screenshot({ ...common, type: 'png' });
        return { bytes, mimeType: 'image/png', width, height, clipped: false };
    }
    const pageHeight = await page.evaluate(() => Math.max(
        document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0,
    )).catch(() => height);
    const total = Math.max(height, Number(pageHeight) || height);
    const shotHeight = Math.min(total, MAX_FULL_PAGE_HEIGHT);
    const bytes = await page.screenshot({
        ...common, type: 'jpeg', quality: 82, fullPage: true,
        ...(total > MAX_FULL_PAGE_HEIGHT ? { clip: { x: 0, y: 0, width, height: MAX_FULL_PAGE_HEIGHT } } : {}),
    });
    return { bytes, mimeType: 'image/jpeg', width, height: shotHeight, clipped: total > MAX_FULL_PAGE_HEIGHT };
}

/**
 * @typedef {{ bytes: Buffer, mimeType: string, width: number, height: number, viewport: ViewportName,
 *   fullPage: boolean, clipped: boolean, scrolledTo: boolean | null, finalUrl: string, title: string,
 *   httpStatus: number | null, consent: import('./cookieConsent').ConsentOutcome }} PageScreenshot
 */

/**
 * @param {Context} context
 * @param {{ target: URL, name: ViewportName, fullPage: boolean, scrollTo: string }} job
 * @returns {Promise<PageScreenshot>}
 */
async function photograph(context, { target, name, fullPage, scrollTo }) {
    await screenContextRequests(context);
    await keepInOneTab(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const httpStatus = await openPage(page, target);
    await settlePage(page);
    const consent = await dismissCookieBanners(page);
    if (fullPage) await loadLazyContent(page);
    const scrolledTo = !fullPage && scrollTo ? await scrollToText(page, scrollTo) : null;
    const { width, height } = VIEWPORTS[name];
    const picture = await takePicture(page, { fullPage, width, height });
    const title = await page.title().catch(() => '');
    return {
        ...picture,
        viewport: name,
        fullPage,
        scrolledTo,
        finalUrl: page.url(),
        title: String(title || '').slice(0, 300),
        httpStatus,
        consent,
    };
}

/**
 * @param {{ url: unknown, viewport?: unknown, fullPage?: unknown, scrollTo?: unknown }} args
 * @param {{ browserProvider?: { withContext: (opts: object, fn: (context: Context) => Promise<PageScreenshot>) => Promise<PageScreenshot> } }} [deps]
 * @returns {Promise<PageScreenshot>}
 */
async function captureUrlScreenshot(args, deps = {}) {
    const target = targetUrl(args.url);
    const name = viewportName(args.viewport);
    const fullPage = args.fullPage === true || args.fullPage === 'true';
    const scrollTo = typeof args.scrollTo === 'string' ? args.scrollTo.trim().slice(0, MAX_SCROLL_TO_LENGTH) : '';
    const provider = deps.browserProvider || featureModule('services/browserProvider');
    return provider.withContext(contextOptionsFor(name), (context) => photograph(context, { target, name, fullPage, scrollTo }));
}

module.exports = {
    captureUrlScreenshot,
    ScreenshotError,
    VIEWPORTS,
    MAX_FULL_PAGE_HEIGHT,
    takePicture,
    _internals: { targetUrl, viewportName, contextOptionsFor, openPage },
};
