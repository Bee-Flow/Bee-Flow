// @typecheck strict
'use strict';

/* global window, document */

/**
 * The browse agent's hands: the pw_* tools the inner model of browse_web calls,
 * and what each does to the live page (services/browserAgentDriver.js runs the loop).
 *
 *   TOOLS / UNIFIED_TOOLS                     the tool list (./browserAgentToolDefs.js)
 *   executeBrowserTool(page, name, input, state)   one call; answers a JSON-able result,
 *                                             throws only for a Playwright failure the loop reports
 *
 * How the model finds its way:
 *   pw_snapshot   the page's accessibility tree with a ref per element ([ref=e12]),
 *                 Playwright's aria snapshot in its "ai" mode, iframes included
 *   pw_click / pw_type / pw_select / pw_get_text / pw_scroll take that `ref`
 *                 (role+name and a CSS selector still work as a fallback)
 *   pw_navigate   answers the title, a text preview and whether a cookie banner was closed,
 *                 so reading a simple page costs no extra step
 *   pw_get_text   a window of the text (offset), or with `find` the passages around a phrase
 *   pw_screenshot the page as a picture: for the model to look at when it can see
 *                 images, and with keep:true for the person as well (shown in the chat)
 *   pw_back, pw_press, pw_wait, pw_extract, pw_done
 *
 * Every navigation runs under core/browser/pageGuard.js (the context route set
 * up by the driver) and closes the cookie banner (core/browser/cookieConsent.js).
 * A PDF is never rendered: it is fetched through the SSRF-guarded safeFetch and
 * read with pdfjs (readPdfSecurely).
 */

const { bestEffort } = require('../utils/bestEffort');
const { findPassages } = require('../utils/textPassages');
const { hostAllowed, settlePage } = require('../core/browser/pageGuard');
const { dismissCookieBanners } = require('../core/browser/cookieConsent');
const { takePicture } = require('../core/browser/pageScreenshot');
const { TOOLS, UNIFIED_TOOLS, PRESSABLE_KEYS, MAX_WAIT_MS } = require('./browserAgentToolDefs');

const SNAPSHOT_MAX_CHARS = 12000;
const TEXT_WINDOW_CHARS = 10000;
const PREVIEW_CHARS = 1500;
const LAST_TEXT_KEEP_CHARS = 20000;
const PDF_RESULT_CHARS = 12000;
const MAX_KEPT_SHOTS = 3;

/**
 * @typedef {import('playwright').Page} Page
 * @typedef {import('playwright').Locator} Locator
 * @typedef {{ bytes: Buffer, mimeType: string, width: number, height: number, clipped: boolean, url: string, caption: string, fullPage: boolean }} KeptShot
 * @typedef {{
 *   extracted: string[],
 *   allowedHosts: string[] | null,
 *   canSee: boolean,
 *   lastText: { url: string, text: string } | null,
 *   shotsForModel: Buffer[],
 *   keptShots: KeptShot[],
 *   stepTimeoutMs: number,
 *   navTimeoutMs: number,
 *   readPdf: (url: string) => Promise<{ text: string, bytes: number }>,
 * }} BrowserState
 * @typedef {Record<string, unknown>} ToolInput
 * @typedef {Record<string, unknown> & { ok: boolean }} ToolResult
 */

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** A ref as Playwright writes it in an ai snapshot: "e12", "f1e3". @param {string} ref */
function validRef(ref) {
    if (!ref || ref.length > 16) return false;
    for (const ch of ref) {
        if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'))) return false;
    }
    return true;
}

/**
 * The element an input points at: ref first, then role+name, then a CSS selector.
 * @param {Page} page @param {ToolInput} input
 * @returns {Locator}
 */
function locatorFor(page, input) {
    const ref = str(input.ref);
    if (ref) {
        if (!validRef(ref)) throw new Error(`invalid ref "${ref.slice(0, 20)}": use a ref from the latest pw_snapshot, like e12`);
        return page.locator(`aria-ref=${ref}`);
    }
    const role = str(input.role);
    const name = str(input.name);
    if (role) return page.getByRole(/** @type {Parameters<Page['getByRole']>[0]} */ (role), name ? { name } : {}).first();
    const selector = str(input.selector);
    if (selector) return page.locator(selector).first();
    throw new Error('point at the element with a ref from pw_snapshot (or role+name, or a CSS selector)');
}

/** @param {Page} page */
async function pageTitle(page) {
    return String(await page.title().catch(() => '') || '').slice(0, 200);
}

/** @param {Page} page */
async function bodyText(page, timeout = 8000) {
    return String(await page.locator('body').innerText({ timeout }).catch(() => '') || '');
}

/** @param {unknown} url */
function looksLikePdf(url) {
    const lower = String(url || '').toLowerCase().split('#')[0].split('?')[0];
    return lower.endsWith('.pdf');
}

/** @param {BrowserState} state @param {string} url @returns {Promise<ToolResult>} */
async function readPdf(state, url) {
    try {
        const { text, bytes } = await state.readPdf(url);
        if (!text || text.length < 20) return { ok: false, error: 'This PDF has no extractable text (it may be a scanned/image-only document).' };
        state.lastText = { url, text: text.slice(0, LAST_TEXT_KEEP_CHARS) };
        return { ok: true, url, kind: 'pdf', bytes, totalChars: text.length, truncated: text.length > PDF_RESULT_CHARS, text: text.slice(0, PDF_RESULT_CHARS) };
    } catch (e) {
        return { ok: false, error: `Could not read the PDF: ${/** @type {Error} */ (e).message}` };
    }
}

/** @param {string} url @param {BrowserState} state @returns {ToolResult | null} the refusal, or null */
function navigationRefusal(url, state) {
    if (!url) return { ok: false, error: 'url is required' };
    if (!state.allowedHosts) return null;
    /** @type {string | null} */
    let host = null;
    try { host = new URL(url).hostname; } catch (_) { return null; /* goto fails it with a readable error */ }
    if (hostAllowed(host, state.allowedHosts)) return null;
    return { ok: false, error: `domain_not_allowed: ${host}. This app only permits: ${state.allowedHosts.join(', ')}.` };
}

/** @param {import('../core/browser/cookieConsent').ConsentOutcome} consent */
function consentNote(consent) {
    if (!consent.dismissed) return undefined;
    return consent.choice === 'reject' ? 'A cookie banner was closed (cookies refused).' : 'A cookie banner was closed (accepted: it had no refuse button).';
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function navigate(page, input, state) {
    const url = str(input.url);
    const refusal = navigationRefusal(url, state);
    if (refusal) return refusal;
    if (looksLikePdf(url)) return readPdf(state, url);
    try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: state.navTimeoutMs });
    } catch (navErr) {
        // A PDF without a .pdf suffix starts a download instead of a page.
        if (String(/** @type {Error} */ (navErr).message).toLowerCase().includes('download is starting')) return readPdf(state, url);
        throw navErr;
    }
    await settlePage(page, { idleMs: 5000 });
    const consent = await dismissCookieBanners(page);
    const text = await bodyText(page);
    state.lastText = { url: page.url(), text: text.slice(0, LAST_TEXT_KEEP_CHARS) };
    return {
        ok: true, url: page.url(), title: await pageTitle(page),
        ...(consentNote(consent) ? { cookieBanner: consentNote(consent) } : {}),
        totalChars: text.length,
        preview: text.slice(0, PREVIEW_CHARS),
        ...(text.length > PREVIEW_CHARS ? { more: 'Only the start of the text is above: pw_get_text reads on (offset/find), pw_snapshot shows what you can click.' } : {}),
        ...(text.length < 200 ? { note: 'Very little text: the page may still be loading (pw_wait), need a click, or block automated browsers.' } : {}),
    };
}

/** @param {Page} page @param {BrowserState} state @returns {Promise<ToolResult>} */
async function snapshot(page, state) {
    const tree = await page.ariaSnapshot({ mode: 'ai', timeout: state.stepTimeoutMs });
    const truncated = tree.length > SNAPSHOT_MAX_CHARS;
    return {
        ok: true, url: page.url(),
        tree: tree.slice(0, SNAPSHOT_MAX_CHARS),
        ...(truncated ? { truncated: `The tree is cut at ${SNAPSHOT_MAX_CHARS} of ${tree.length} characters: scroll or read with pw_get_text for the rest.` } : {}),
    };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function getText(page, input, state) {
    const whole = !str(input.ref) && !str(input.selector);
    const target = whole ? page.locator('body') : locatorFor(page, input);
    const text = String(await target.innerText({ timeout: state.stepTimeoutMs }) || '');
    if (whole) state.lastText = { url: page.url(), text: text.slice(0, LAST_TEXT_KEEP_CHARS) };
    const find = str(input.find).slice(0, 200);
    if (find) {
        const { totalMatches, passages, passagesOmitted } = findPassages(text, find);
        if (totalMatches > 0) return { ok: true, url: page.url(), find, totalMatches, matches: passages, ...(passagesOmitted ? { passagesOmitted } : {}) };
        return { ok: true, url: page.url(), find, totalMatches: 0, note: `"${find}" is not in the text of this ${whole ? 'page' : 'element'}.`, totalChars: text.length };
    }
    const offset = Math.max(0, Math.min(Number(input.offset) || 0, text.length));
    const end = Math.min(text.length, offset + TEXT_WINDOW_CHARS);
    return {
        ok: true, url: page.url(), totalChars: text.length, offset, text: text.slice(offset, end),
        ...(end < text.length ? { nextOffset: end } : {}),
    };
}

/** @param {Page} page @param {BrowserState} state */
async function afterAction(page, state) {
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(4000, state.stepTimeoutMs) }).catch((e) => bestEffort('services/browserAgentTools:afterAction', e));
    await page.waitForTimeout(300);
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function click(page, input, state) {
    const before = page.url();
    await locatorFor(page, input).click({ timeout: state.stepTimeoutMs });
    await afterAction(page, state);
    const url = page.url();
    if (url !== before) {
        await settlePage(page, { idleMs: 4000 });
        await dismissCookieBanners(page);
    }
    return { ok: true, url, ...(url !== before ? { navigated: true, title: await pageTitle(page) } : {}) };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function type(page, input, state) {
    const text = typeof input.text === 'string' ? input.text : '';
    const pointed = str(input.ref) || str(input.role) || str(input.selector);
    const target = pointed ? locatorFor(page, input) : page.locator('input:visible, textarea:visible').first();
    await target.fill(text, { timeout: state.stepTimeoutMs });
    if (input.submit === true) {
        await target.press('Enter');
        await afterAction(page, state);
        await settlePage(page, { idleMs: 4000 });
    }
    return { ok: true, typed: text.length, url: page.url() };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function select(page, input, state) {
    const option = str(input.option);
    if (!option) return { ok: false, error: 'option is required' };
    const target = locatorFor(page, input);
    const chosen = await target.selectOption({ label: option }, { timeout: state.stepTimeoutMs })
        .catch(() => target.selectOption(option, { timeout: state.stepTimeoutMs }));
    await afterAction(page, state);
    return { ok: true, selected: chosen, url: page.url() };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function press(page, input, state) {
    const key = str(input.key);
    if (!PRESSABLE_KEYS.includes(key)) return { ok: false, error: `key must be one of: ${PRESSABLE_KEYS.join(', ')}` };
    await page.keyboard.press(key === 'Space' ? ' ' : key);
    await afterAction(page, state);
    return { ok: true, url: page.url() };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function scroll(page, input, state) {
    if (str(input.ref) || str(input.selector)) {
        await locatorFor(page, input).scrollIntoViewIfNeeded({ timeout: state.stepTimeoutMs });
    } else {
        await page.evaluate((d) => {
            if (d === 'bottom') window.scrollTo(0, document.body.scrollHeight);
            else if (d === 'top') window.scrollTo(0, 0);
            else if (d === 'up') window.scrollBy(0, -window.innerHeight * 0.9);
            else window.scrollBy(0, window.innerHeight * 0.9);
        }, str(input.direction) || 'down');
    }
    await page.waitForTimeout(400);
    return { ok: true };
}

/** @param {Page} page @param {BrowserState} state @returns {Promise<ToolResult>} */
async function back(page, state) {
    const response = await page.goBack({ waitUntil: 'domcontentloaded', timeout: state.navTimeoutMs });
    if (!response && page.url() === 'about:blank') return { ok: false, error: 'There is no previous page.' };
    await settlePage(page, { idleMs: 3000 });
    return { ok: true, url: page.url(), title: await pageTitle(page) };
}

/** @param {Page} page @param {ToolInput} input @returns {Promise<ToolResult>} */
async function wait(page, input) {
    const ms = Math.min(Math.max(Number(input.ms) || 0, 0), MAX_WAIT_MS);
    const text = str(input.text).slice(0, 200);
    if (text) {
        const seen = await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: ms || MAX_WAIT_MS })
            .then(() => true, () => false);
        return { ok: true, appeared: seen, ...(seen ? {} : { note: `"${text}" did not appear.` }) };
    }
    await page.waitForTimeout(ms || 1500);
    return { ok: true };
}

/** @param {Page} page @param {ToolInput} input @param {BrowserState} state @returns {Promise<ToolResult>} */
async function screenshot(page, input, state) {
    const keep = input.keep === true && state.keptShots.length < MAX_KEPT_SHOTS;
    const fullPage = keep && input.full_page === true;
    if (!state.canSee && !keep) {
        return { ok: false, error: 'Your model cannot see images. Read the page with pw_get_text; use keep:true only when the person should get the screenshot.' };
    }
    if (state.canSee) {
        state.shotsForModel.push(await page.screenshot({ type: 'jpeg', quality: 70, timeout: state.stepTimeoutMs, animations: 'disabled', caret: 'hide' }));
    }
    if (keep) {
        const size = page.viewportSize() || { width: 1280, height: 800 };
        const picture = await takePicture(page, { fullPage, width: size.width, height: size.height });
        state.keptShots.push({ ...picture, url: page.url(), caption: str(input.caption).slice(0, 120), fullPage });
    }
    return {
        ok: true, url: page.url(),
        ...(state.canSee ? { seen: 'The screenshot follows in the next message: look at it.' } : {}),
        ...(keep ? { kept: 'It will be shown to the person in the chat.' } : {}),
        ...(input.keep === true && !keep ? { note: `At most ${MAX_KEPT_SHOTS} screenshots are kept for the person; this one is not.` } : {}),
    };
}

/** @param {Page | null} page @param {ToolInput} input @param {BrowserState} state @returns {ToolResult} */
function extract(page, input, state) {
    const text = str(input.text);
    if (!text) return { ok: false, error: 'text is required' };
    /** @type {string} */
    let url = '';
    try { url = page ? page.url() : ''; } catch (_) { url = ''; }
    const sourced = url && url !== 'about:blank' && !text.includes(url) ? `${text}\n(Source: ${url})` : text;
    state.extracted.push(sourced);
    return { ok: true, saved: text.length };
}

/**
 * The handler of each tool. Every handler takes (page, input, state).
 * @type {Record<string, (page: Page, input: ToolInput, state: BrowserState) => Promise<ToolResult> | ToolResult>}
 */
const HANDLERS = {
    pw_navigate: navigate,
    pw_snapshot: (page, _input, state) => snapshot(page, state),
    pw_get_text: getText,
    pw_click: click,
    pw_type: type,
    pw_select: select,
    pw_press: press,
    pw_scroll: scroll,
    pw_back: (page, _input, state) => back(page, state),
    pw_wait: (page, input) => wait(page, input),
    pw_screenshot: screenshot,
    pw_extract: extract,
    pw_done: (_page, input) => ({ ok: true, done: true, summary: str(input.summary).slice(0, 2000) }),
};

/**
 * Run one pw_* tool against the page.
 * @param {Page} page @param {string} name @param {ToolInput} input @param {BrowserState} state
 * @returns {Promise<ToolResult>}
 */
async function executeBrowserTool(page, name, input, state) {
    const handler = Object.hasOwn(HANDLERS, name) ? HANDLERS[name] : null;
    if (!handler) return { ok: false, error: `unknown_tool: ${name}` };
    return handler(page, input && typeof input === 'object' ? input : {}, state);
}

module.exports = {
    TOOLS,
    UNIFIED_TOOLS,
    executeBrowserTool,
    looksLikePdf,
    PDF_RESULT_CHARS,
    MAX_KEPT_SHOTS,
    _internals: { locatorFor, validRef, navigationRefusal },
};
