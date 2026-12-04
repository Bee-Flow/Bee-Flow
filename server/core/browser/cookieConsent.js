// @typecheck strict
'use strict';

/* global document, location, getComputedStyle */

/**
 * Cookie and consent banners in the shared browser: close them before a page is
 * read or photographed, so a screenshot shows the page and not the banner, and
 * the browse agent does not spend a step on it.
 *
 * Refusing comes first ("Alles weigeren", "Reject all", "Only necessary"); a
 * banner without a refuse button is accepted. The context is thrown away after
 * the call, so either choice lives only as long as that one page view.
 *
 *   dismissCookieBanners(page)   one pass over every frame of the page;
 *                                answers { dismissed, choice, label } and never throws
 *
 * The in-page search (`clickConsentButton`) is plain DOM code that Playwright
 * runs in each frame: the frame of a consent manager (Sourcepoint, TrustArc)
 * included, and the open shadow roots (Usercentrics) as well. A button counts
 * only when it is visible, has a short label from the lists below, and sits in
 * something that reads as a consent banner (its id, class, aria label or text
 * names cookies, consent or privacy), or in a consent manager's own frame. The
 * well-known manager buttons are tried by id first.
 */

const { bestEffort } = require('../../utils/bestEffort');

/** Labels of a refuse button, lower case, as the whole label or its first words. */
const REJECT_LABELS = Object.freeze([
    'alles weigeren', 'alle cookies weigeren', 'weigeren', 'cookies weigeren', 'alleen noodzakelijke cookies',
    'alleen noodzakelijke', 'alleen noodzakelijk', 'alleen functionele cookies', 'alleen functioneel',
    'alleen essentiële cookies', 'noodzakelijke cookies', 'niet akkoord', 'nee, bedankt',
    'reject all', 'reject all cookies', 'reject', 'reject cookies', 'decline', 'decline all', 'decline cookies',
    'only necessary', 'only necessary cookies', 'only essential', 'only essential cookies', 'necessary only',
    'necessary cookies only', 'essential only', 'essential cookies only', 'use necessary cookies only',
    'refuse', 'refuse all', 'deny', 'deny all', 'no, thanks', 'no thanks',
    'alle ablehnen', 'ablehnen', 'nur notwendige', 'nur notwendige cookies', 'nur essenzielle cookies',
    'tout refuser', 'refuser', 'continuer sans accepter', 'rechazar', 'rechazar todo', 'rifiuta', 'rifiuta tutto',
]);

/** Labels of an accept button, lower case, as the whole label or its first words. */
const ACCEPT_LABELS = Object.freeze([
    'alles accepteren', 'alle cookies accepteren', 'accepteren', 'cookies accepteren', 'accepteer',
    'accepteer alles', 'accepteer alle cookies', 'akkoord', 'ik ga akkoord', 'ja, ik ga akkoord', 'toestaan',
    'alles toestaan', 'alle cookies toestaan', 'prima', 'oké', 'oke',
    'accept all', 'accept all cookies', 'accept', 'accept cookies', 'accept and close', 'allow all',
    'allow all cookies', 'allow cookies', 'allow', 'agree', 'agree and close', 'i agree', 'i accept',
    'got it', 'ok', 'okay', 'yes, i agree',
    'alle akzeptieren', 'akzeptieren', 'alle cookies akzeptieren', 'zustimmen', 'einverstanden',
    'tout accepter', 'accepter', "j'accepte", 'accepter et fermer', 'aceptar', 'aceptar todo', 'accetta', 'accetta tutto',
]);

/** The buttons of the common consent managers, by selector. */
const KNOWN_BUTTONS = Object.freeze({
    reject: [
        '#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#didomi-notice-disagree-button',
        '.cky-btn-reject', '#cmpwelcomebtnno', '.cmpboxbtnno', '#truste-consent-required', '.qc-cmp2-summary-buttons button[mode="secondary"]',
        '[data-testid="uc-deny-all-button"]', 'button.sp_choice_type_REJECT_ALL', '.fc-cta-do-not-consent',
        '#hs-eu-decline-button', '.cc-deny', '#cookiescript_reject', '.iubenda-cs-reject-btn',
    ],
    accept: [
        '#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
        '#CybotCookiebotDialogBodyButtonAccept', '#didomi-notice-agree-button', '.cky-btn-accept', '#cmpwelcomebtnyes',
        '.cmpboxbtnyes', '#truste-consent-button', '.qc-cmp2-summary-buttons button[mode="primary"]',
        '[data-testid="uc-accept-all-button"]', 'button.sp_choice_type_11', '.fc-cta-consent', '#hs-eu-confirmation-button',
        '.cc-allow', '.cc-dismiss', '#cookiescript_accept', '.iubenda-cs-accept-btn',
    ],
});

/** Words in an id, class, aria label or frame address that mark a consent banner. */
const CONSENT_MARKERS = Object.freeze(['cookie', 'consent', 'gdpr', 'privacy', 'cmp', 'toestemming', 'datenschutz', 'sp_message']);

const SETTLE_AFTER_CLICK_MS = 600;

/**
 * Runs INSIDE a frame of the page (Playwright serialises it): no closure, no
 * imports. Clicks the first matching button and answers its label, or null.
 * @param {{ choice: 'reject' | 'accept', labels: string[], known: string[], markers: string[] }} arg
 * @returns {string | null}
 */
function clickConsentButton(arg) {
    const { labels, known, markers } = arg;
    const lower = (/** @type {unknown} */ v) => String(v || '').toLowerCase();
    const hasMarker = (/** @type {string} */ text) => markers.some((m) => text.includes(m));
    const frameIsConsent = hasMarker(lower(location.href));

    /** @param {Element} el */
    const visible = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const s = getComputedStyle(el);
        return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity || '1') > 0.05;
    };
    /** @param {Element} el */
    const labelOf = (el) => {
        const input = /** @type {HTMLInputElement} */ (el);
        const raw = (/** @type {HTMLElement} */ (el).innerText || input.value || el.getAttribute('aria-label') || '');
        return raw.split(/\s+/).join(' ').trim().toLowerCase();
    };
    /** @param {string} label */
    const labelMatches = (label) => !!label && label.length <= 48
        && labels.some((w) => label === w || label.startsWith(`${w} `) || label.startsWith(`${w},`));
    // A banner is a SMALL box: its text names cookies or consent. The page
    // body, <main> and other large containers are never read for that, or a
    // "Weigeren" button in an article would count because a banner sits on the same page.
    const PAGE_LEVEL = ['body', 'html', 'main', 'article'];
    /** @param {Element} el */
    const inConsentBanner = (el) => {
        if (frameIsConsent) return true;
        /** @type {Element | null} */
        let node = el;
        for (let depth = 0; node && depth < 10; depth += 1) {
            if (PAGE_LEVEL.includes(lower(node.tagName))) return false;
            const tag = `${lower(node.id)} ${lower(node.getAttribute('class'))} ${lower(node.getAttribute('aria-label'))}`;
            if (hasMarker(tag)) return true;
            const text = lower(/** @type {HTMLElement} */ (node).innerText);
            if (depth >= 1 && text.length <= 1500 && hasMarker(text)) return true;
            const parent = /** @type {Element | null} */ (node.parentElement || /** @type {ShadowRoot} */ (node.getRootNode()).host || null);
            node = parent === node ? null : parent;
        }
        return false;
    };

    /** Every root to search: the document and the open shadow roots under it (bounded). */
    const roots = /** @type {(Document | ShadowRoot)[]} */ ([document]);
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length && roots.length < 25; i += 1) {
        const sr = all[i].shadowRoot;
        if (sr) roots.push(sr);
    }

    for (const root of roots) {
        for (const sel of known) {
            /** @type {Element | null} */
            let el = null;
            try { el = root.querySelector(sel); } catch { el = null; }
            if (el && visible(el)) { /** @type {HTMLElement} */ (el).click(); return labelOf(el) || sel; }
        }
    }
    for (const root of roots) {
        const candidates = root.querySelectorAll('button, [role="button"], a[href="#"], a:not([href]), input[type="button"], input[type="submit"]');
        for (const el of candidates) {
            const label = labelOf(el);
            if (!labelMatches(label) || !visible(el) || !inConsentBanner(el)) continue;
            /** @type {HTMLElement} */ (el).click();
            return label;
        }
    }
    return null;
}

/**
 * @typedef {{ frames(): ConsentFrame[], waitForTimeout(ms: number): Promise<void> }} ConsentPage
 * @typedef {{ evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>, isDetached?(): boolean }} ConsentFrame
 * @typedef {{ dismissed: boolean, choice: 'reject' | 'accept' | null, label: string | null }} ConsentOutcome
 */

/**
 * One choice over every frame: the first frame where a button was clicked wins.
 * @param {ConsentPage} page
 * @param {'reject' | 'accept'} choice
 * @returns {Promise<string | null>}
 */
async function clickInFrames(page, choice) {
    const arg = {
        choice,
        labels: [...(choice === 'reject' ? REJECT_LABELS : ACCEPT_LABELS)],
        known: [...KNOWN_BUTTONS[choice]],
        markers: [...CONSENT_MARKERS],
    };
    for (const frame of page.frames()) {
        if (frame.isDetached?.()) continue;
        try {
            const label = await frame.evaluate(clickConsentButton, arg);
            if (label) return label;
        } catch (err) {
            // A frame that navigated away or closed while we looked: try the next one.
            bestEffort('core/browser/cookieConsent:clickInFrames', err);
        }
    }
    return null;
}

/**
 * Close the cookie banner of the page, refusing where the banner allows it.
 * Best effort: a page without a banner, or one this does not recognise, comes
 * back `{ dismissed: false }`.
 * @param {ConsentPage} page
 * @returns {Promise<ConsentOutcome>}
 */
async function dismissCookieBanners(page) {
    try {
        for (const choice of /** @type {const} */ (['reject', 'accept'])) {
            const label = await clickInFrames(page, choice);
            if (label) {
                await page.waitForTimeout(SETTLE_AFTER_CLICK_MS).catch((e) => bestEffort('core/browser/cookieConsent:settle', e));
                return { dismissed: true, choice, label };
            }
        }
    } catch (err) {
        bestEffort('core/browser/cookieConsent:dismissCookieBanners', err);
    }
    return { dismissed: false, choice: null, label: null };
}

module.exports = {
    dismissCookieBanners,
    REJECT_LABELS,
    ACCEPT_LABELS,
    KNOWN_BUTTONS,
    _internals: { clickConsentButton, CONSENT_MARKERS },
};
