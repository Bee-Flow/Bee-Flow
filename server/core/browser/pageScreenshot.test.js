/**
 * The web screenshot (core/browser/pageScreenshot.js) and the cookie banner it
 * closes first (./cookieConsent.js).
 *
 * The checks of an address and the viewports run everywhere. The pictures
 * themselves need a real Chromium (opt-in):
 *
 *   DOCUMENT_BROWSER=/opt/pw-browsers/chromium-1255/chrome-linux64/chrome \
 *     node --test core/browser/pageScreenshot.test.js
 *
 * The pages are served by a route of the test on https://site.test/, registered
 * after the SSRF screen so it answers first (the screen itself is tested in
 * ./pageGuard.test.js).
 */

'use strict';

/* global window */

const test = require('node:test');
const assert = require('node:assert/strict');
const { captureUrlScreenshot, ScreenshotError, VIEWPORTS, MAX_FULL_PAGE_HEIGHT, _internals } = require('./pageScreenshot');
const { dismissCookieBanners } = require('./cookieConsent');

const executablePath = process.env.DOCUMENT_BROWSER;

// ── Without a browser ───────────────────────────────────────────────────────

test('targetUrl: only an absolute http(s) address', () => {
    assert.strictEqual(_internals.targetUrl(' https://example.com/a ').href, 'https://example.com/a');
    for (const bad of ['', '   ', 'example.com', 'file:///etc/passwd', 'javascript:alert(1)', 42]) {
        assert.throws(() => _internals.targetUrl(bad), (e) => e instanceof ScreenshotError && e.code === 'invalid_url', String(bad));
    }
});

test('viewports: desktop by default, the phone and tablet as mobile devices', () => {
    assert.strictEqual(_internals.viewportName(undefined), 'desktop');
    assert.strictEqual(_internals.viewportName('MOBILE'), 'mobile');
    assert.strictEqual(_internals.viewportName('watch'), 'desktop');
    const phone = _internals.contextOptionsFor('mobile');
    assert.deepStrictEqual(phone.viewport, { width: VIEWPORTS.mobile.width, height: VIEWPORTS.mobile.height });
    assert.strictEqual(phone.isMobile, true);
    assert.match(phone.userAgent, /iPhone/);
    assert.strictEqual(_internals.contextOptionsFor('desktop').userAgent, undefined);
});

test('openPage: a failed navigation becomes an error the model can act on', async () => {
    const failing = (message) => ({ goto: async () => { throw new Error(message); } });
    const target = new URL('https://example.com/');
    const codeOf = async (message) => _internals.openPage(failing(message), target).catch((e) => e.code);
    assert.strictEqual(await codeOf('page.goto: Download is starting'), 'download');
    assert.strictEqual(await codeOf('page.goto: net::ERR_BLOCKED_BY_CLIENT at https://example.com/'), 'blocked');
    assert.strictEqual(await codeOf('page.goto: Timeout 25000ms exceeded.'), 'timeout');
    assert.strictEqual(await codeOf('page.goto: net::ERR_NAME_NOT_RESOLVED'), 'not_found');
    assert.strictEqual(await codeOf('page.goto: net::ERR_CONNECTION_RESET'), 'navigation');
});

test('captureUrlScreenshot: a bad address is refused before the browser is asked', async () => {
    let asked = false;
    const browserProvider = { withContext: async () => { asked = true; } };
    await assert.rejects(captureUrlScreenshot({ url: 'ftp://example.com/' }, { browserProvider }), /http and https/);
    assert.strictEqual(asked, false);
});

// ── With a real browser (opt-in) ────────────────────────────────────────────

const BANNER = '<div id="onetrust-banner-sdk" style="position:fixed;bottom:0;left:0;right:0;background:#fff;padding:20px">'
    + 'We use cookies <button id="onetrust-accept-btn-handler" onclick="document.getElementById(\'onetrust-banner-sdk\').remove();window.consent=\'accept\'">Accept all</button>'
    + '<button id="onetrust-reject-all-handler" onclick="document.getElementById(\'onetrust-banner-sdk\').remove();window.consent=\'reject\'">Reject all</button></div>';
const PAGES = {
    '/': `<!doctype html><html><head><meta charset="utf-8"><title>Startpagina</title></head><body style="margin:0;font-family:sans-serif">
        <h1>Welkom bij de winkel</h1>${'<p>Gewone tekst over het assortiment.</p>'.repeat(60)}
        <h2 id="prijzen">Prijzen en abonnementen</h2>${'<p>Meer tekst onder de prijzen.</p>'.repeat(200)}${BANNER}</body></html>`,
    '/tall': `<!doctype html><html><head><meta charset="utf-8"><title>Lang</title></head><body><div style="height:${MAX_FULL_PAGE_HEIGHT + 4000}px;background:linear-gradient(#fff,#36c)">Lang</div></body></html>`,
    '/missing': null,
};

/** A local Chromium as the browser provider; the test's own route serves https://site.test/. */
function localProvider() {
    /** @type {any} */
    let browser = null;
    const fulfil = async (route) => {
        const path = new URL(route.request().url()).pathname;
        const body = PAGES[path];
        if (body === undefined || body === null) return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Niet gevonden</title><h1>404</h1>' });
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    };
    return {
        async withContext(options, run) {
            browser = browser || await require('playwright').chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
            const context = await browser.newContext(options);
            const wrapped = new Proxy(context, {
                get(target, prop) {
                    if (prop === 'route') {
                        return async (pattern, handler) => {
                            await target.route(pattern, handler);
                            await target.route('https://site.test/**', fulfil);
                        };
                    }
                    const value = target[prop];
                    return typeof value === 'function' ? value.bind(target) : value;
                },
            });
            try { return await run(wrapped); } finally { await context.close(); }
        },
        close: async () => { if (browser) await browser.close(); },
    };
}

const provider = executablePath ? localProvider() : null;
test.after(async () => { if (provider) await provider.close(); });
const opt = { skip: !executablePath };
const deps = () => ({ browserProvider: provider });

/** @param {Buffer} bytes */
const pngSize = (bytes) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

test('a desktop picture: PNG of the first screen, the cookie banner refused first', opt, async () => {
    const shot = await captureUrlScreenshot({ url: 'https://site.test/' }, deps());
    assert.strictEqual(shot.mimeType, 'image/png');
    assert.deepStrictEqual(pngSize(shot.bytes), { width: VIEWPORTS.desktop.width, height: VIEWPORTS.desktop.height });
    assert.strictEqual(shot.title, 'Startpagina');
    assert.strictEqual(shot.httpStatus, 200);
    assert.deepStrictEqual({ dismissed: shot.consent.dismissed, choice: shot.consent.choice }, { dismissed: true, choice: 'reject' });
});

test('a phone picture at the phone width', opt, async () => {
    const shot = await captureUrlScreenshot({ url: 'https://site.test/', viewport: 'mobile' }, deps());
    assert.strictEqual(pngSize(shot.bytes).width, VIEWPORTS.mobile.width);
    assert.strictEqual(shot.viewport, 'mobile');
});

test('scroll_to: the picture starts at the phrase; a phrase that is not there says so', opt, async () => {
    const found = await captureUrlScreenshot({ url: 'https://site.test/', scrollTo: 'Prijzen en abonnementen' }, deps());
    assert.strictEqual(found.scrolledTo, true);
    const missing = await captureUrlScreenshot({ url: 'https://site.test/', scrollTo: 'staat er niet' }, deps());
    assert.strictEqual(missing.scrolledTo, false);
});

test('a full page: JPEG of the whole page, cut at the maximum height', opt, async () => {
    const shot = await captureUrlScreenshot({ url: 'https://site.test/tall', fullPage: true }, deps());
    assert.strictEqual(shot.mimeType, 'image/jpeg');
    assert.strictEqual(shot.height, MAX_FULL_PAGE_HEIGHT);
    assert.strictEqual(shot.clipped, true);
});

test('an error page is photographed and its status reported', opt, async () => {
    const shot = await captureUrlScreenshot({ url: 'https://site.test/missing' }, deps());
    assert.strictEqual(shot.httpStatus, 404);
});

// ── The cookie banner on its own (opt-in) ───────────────────────────────────

/** @param {string} html */
async function consentOn(html) {
    return provider.withContext({}, async (context) => {
        const page = await context.newPage();
        await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`);
        const outcome = await dismissCookieBanners(page);
        return { outcome, clicked: await page.evaluate(() => window.clicked || null) };
    });
}
const mark = (name) => `onclick="window.clicked='${name}'"`;

test('cookie banner: a Dutch banner is refused, a "weigeren" button outside it is left alone', opt, async () => {
    const { outcome, clicked } = await consentOn(`<main><form><button type="button" ${mark('form')}>Weigeren</button></form></main>
        <div class="cookie-consent" style="position:fixed;bottom:0">Wij gebruiken cookies.
        <button ${mark('accept')}>Alles accepteren</button><button ${mark('reject')}>Alles weigeren</button></div>`);
    assert.strictEqual(outcome.choice, 'reject');
    assert.strictEqual(clicked, 'reject');
});

test('cookie banner: only an accept button, then it is accepted', opt, async () => {
    const { outcome, clicked } = await consentOn(`<div id="cookiebanner">Deze site gebruikt cookies. <button ${mark('accept')}>Akkoord</button></div>`);
    assert.strictEqual(outcome.choice, 'accept');
    assert.strictEqual(clicked, 'accept');
});

test('cookie banner: an ordinary OK button is not a banner, a hidden banner is not clicked', opt, async () => {
    const plain = await consentOn(`<main><p>Bevestig je bestelling.</p><button ${mark('ok')}>OK</button></main>`);
    assert.strictEqual(plain.outcome.dismissed, false);
    assert.strictEqual(plain.clicked, null);
    const hidden = await consentOn(`<div class="cookie-banner" style="display:none"><button ${mark('hidden')}>Alles weigeren</button></div>`);
    assert.strictEqual(hidden.outcome.dismissed, false);
    assert.strictEqual(hidden.clicked, null);
});
