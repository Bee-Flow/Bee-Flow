/**
 * The header of a designed document as a page header (core/documents/render/pageHeader.mts): the wrapper around the
 * lifted header, what the document says about its header, and the per-page answer. The lifting itself needs
 * Chromium: see layoutChromium.test.js.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { liftPageHeader, pageHeaderInfo, headerPresence } = require('./pageHeader.mts');
const { bandScript, bandTemplate } = require('./pageBand.mts');

const doc = (body, css = '') => `<!DOCTYPE html><html><head><style>${css}</style></head><body>${body}</body></html>`;

test('the header template carries the side margins and the space above it; the footer template the space under it', () => {
    const header = bandTemplate('header', '<header>Bedrijf</header>', { ml: 60.4, mr: 60.4, inset: 18.9 });
    assert.match(header, /padding:19px 60px 0 60px/);
    assert.match(bandTemplate('footer', '<footer>x</footer>', { ml: 60, mr: 61, inset: 19 }), /padding:0 61px 19px 60px/);
});

test('the header is lifted in print media, and the answer becomes Chromium\'s template', async () => {
    const calls = [];
    const page = {
        emulateMedia: async (o) => { calls.push(o.media); },
        evaluate: async (script) => { calls.push(script === bandScript('header')); return { html: '<header>x</header>', height: 40, margin: 120, ml: 60, mr: 60, inset: 19, firstPageOnly: true, text: 'x' }; },
    };
    const lifted = await liftPageHeader(page);
    assert.deepStrictEqual(calls, ['print', true]);
    assert.ok(lifted.template.includes('<header>x</header>'));
    assert.deepStrictEqual([lifted.marginTop, lifted.firstPageOnly, lifted.text], [120, true, 'x']);
});

test('no header in the document, or a page that cannot be asked: nothing is lifted and nothing throws', async () => {
    assert.strictEqual(await liftPageHeader({ evaluate: async () => null }), null);
    assert.strictEqual(await liftPageHeader({ evaluate: async () => { throw new Error('closed'); } }), null);
    assert.strictEqual(await liftPageHeader({ evaluate: async () => ({ html: 5 }) }), null);
});

test('the in-page scripts are valid JavaScript and name their opt-outs', () => {
    assert.doesNotThrow(() => new Function(bandScript('header')));
    assert.doesNotThrow(() => new Function(bandScript('footer')));
    assert.ok(bandScript('header').includes('doc-header-repeat') && bandScript('header').includes('doc-header-rest'));
    assert.ok(bandScript('footer').includes('doc-footer-flow'));
});

test('the document says what it will print at the top of its pages', () => {
    assert.deepStrictEqual(pageHeaderInfo(doc('<header class="doc-header doc-header-repeat"><b>Voltaris</b>  Harderwijk</header><h1>Offerte</h1>')), { repeats: true, firstPageOnly: false, text: 'Voltaris Harderwijk' });
    assert.deepStrictEqual(pageHeaderInfo(doc('<div class="doc-header-rest">Offerte 2026-0412</div>')), { repeats: true, firstPageOnly: true, text: 'Offerte 2026-0412' });
    assert.strictEqual(pageHeaderInfo(doc('<header class="doc-header-repeat"><img src="data:image/png;base64,AAAA"></header>')).repeats, true, 'a logo alone is a header');
});

test('repeating is opt-in: a letterhead, whatever its markup, stays on page 1', () => {
    for (const body of [
        '<header class="doc-header">Briefhoofd</header>', '<header>Briefhoofd</header>', '<header class="doc-header doc-header-flow">Briefhoofd</header>',
        '<header class="doc-header-repeat doc-header-flow">Aanvaard maar zonder effect</header>',
        '<section><header class="doc-header-repeat">Kop van een sectie</header></section>', '<p>Geen kop</p>',
        '<header class="doc-header doc-header-repeat" style="display: none">Uit</header>', '<header class="doc-header-repeat"> </header>',
    ]) assert.strictEqual(pageHeaderInfo(doc(body)).repeats, false, body);
    assert.strictEqual(pageHeaderInfo(doc('<header class="doc-header doc-header-repeat">Uit</header>', '.doc-header { display: none }')).repeats, false, 'the design setting "no header"');
    assert.strictEqual(pageHeaderInfo(doc('<div class="doc-header-rest">Aan</div>', '.doc-header { display: none }')).repeats, true, 'a running line is not the design header');
    assert.strictEqual(pageHeaderInfo(doc('<header class="doc-header-repeat">An</header>', '.doc-header-x { display: none } .doc-header-repeat { display: block }')).repeats, true);
    assert.deepStrictEqual(pageHeaderInfo(''), { repeats: false, firstPageOnly: false, text: '' });
    assert.deepStrictEqual(pageHeaderInfo(null), { repeats: false, firstPageOnly: false, text: '' });
});

test('the finished layout is the exact answer when there is one', () => {
    assert.deepStrictEqual(pageHeaderInfo({ contentW: 600, contentH: 900, header: { repeats: true, firstPageOnly: true, text: 'Kop' } }), { repeats: true, firstPageOnly: true, text: 'Kop' });
    assert.strictEqual(pageHeaderInfo({ contentW: 600, contentH: 900, header: null }).repeats, false);
});

test('per page: is the header expected there, and is its text on the page', () => {
    const info = { repeats: true, firstPageOnly: false, text: 'Voltaris Installatietechniek Harderwijk' };
    const pages = ['Harderwijk Installatietechniek Voltaris Offerte', 'Regel 38 Regel 39', 'Voltaris Installatietechniek Harderwijk Regel 70'];
    assert.deepStrictEqual(headerPresence(info, pages).map((p) => [p.page, p.expected, p.found]), [[1, true, true], [2, true, false], [3, true, true]]);
    const rest = { ...info, firstPageOnly: true };
    assert.deepStrictEqual(headerPresence(rest, pages).map((p) => p.expected), [false, true, true]);
    assert.deepStrictEqual(headerPresence({ repeats: true, firstPageOnly: false, text: '' }, pages).map((p) => p.found), [null, null, null]);
    assert.deepStrictEqual(headerPresence({ repeats: false, firstPageOnly: false, text: '' }, pages).map((p) => p.expected), [false, false, false]);
});
