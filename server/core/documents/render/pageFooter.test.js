/**
 * The footer of a designed document as a page footer (core/documents/render/pageFooter.mts): the wrapper around the
 * lifted footer and the answer of the page. The script itself needs Chromium: see layoutChromium.test.js.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { footerTemplate, liftPageFooter, LIFT_SCRIPT } = require('./pageFooter.mts');

test('the template carries the page margins on both sides and the space under the footer', () => {
    const html = footerTemplate('<footer style="font-size:10px">Bedrijf B.V.</footer>', { ml: 60.4, mr: 60.4, inset: 18.9 });
    assert.match(html, /padding:0 60px 19px 60px/);
    assert.ok(html.includes('<footer style="font-size:10px">Bedrijf B.V.</footer>'));
    assert.match(html, /html,body\{margin:0;padding:0\}/);
});

test('the footer is lifted in print media, and the answer becomes Chromium\'s template', async () => {
    const calls = [];
    const page = {
        emulateMedia: async (o) => { calls.push(o.media); },
        evaluate: async (script) => { calls.push(script === LIFT_SCRIPT); return { html: '<footer>x</footer>', height: 25, marginBottom: 70, ml: 60, mr: 60, inset: 19 }; },
    };
    const lifted = await liftPageFooter(page);
    assert.deepStrictEqual(calls, ['print', true]);
    assert.ok(lifted.template.includes('<footer>x</footer>'));
    assert.strictEqual(lifted.marginBottom, 70);
});

test('no footer in the document, or a page that cannot be asked: nothing is lifted and nothing throws', async () => {
    assert.strictEqual(await liftPageFooter({ evaluate: async () => null }), null);
    assert.strictEqual(await liftPageFooter({ evaluate: async () => { throw new Error('closed'); } }), null);
    assert.strictEqual(await liftPageFooter({}), null);
    assert.strictEqual(await liftPageFooter({ evaluate: async () => ({ html: 5 }) }), null);
});

test('the in-page script is valid JavaScript and names its opt-outs', () => {
    assert.doesNotThrow(() => new Function(LIFT_SCRIPT));
    assert.ok(LIFT_SCRIPT.includes('doc-footer-flow'));
});
