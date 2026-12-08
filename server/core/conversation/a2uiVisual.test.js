/**
 * show_visual (a2uiVisual.mts) with its sanitizer (visualHtml.mts, visualCss.mts): what the AI's HTML may keep, the
 * person's own images inlined (and nobody else's), when the tool is offered, and the surface it shows.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/conversation/a2uiVisual.test.js
 */

'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { sanitizeVisualHtml } = require('./visualHtml.mts');
const { sanitizeVisualCss } = require('./visualCss.mts');
const visual = require('./a2uiVisual.mts');
const imageRefs = require('../media/imageAssetRefs.mts');
const { createA2uiTurn } = require('./a2uiTool.mts');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const clean = (html, extra = {}) => sanitizeVisualHtml(html, { budgetBytes: 200000, resolveImage: null, ...extra });

describe('the HTML sanitizer drops everything that runs or reaches another host', () => {
    const cases = [
        ['<script>', '<p>a</p><script>fetch("https://x")</script>', 'script'],
        ['event handler', '<p onclick="x()" onmouseover="y()">a</p>', 'onclick'],
        ['meta refresh', '<meta http-equiv="refresh" content="0;url=https://x"><p>a</p>', 'refresh'],
        ['<base>', '<base href="https://x/"><p>a</p>', '<base'],
        ['<object>', '<object data="https://x/a.swf"></object><p>a</p>', '<object'],
        ['<embed>', '<embed src="https://x/a"><p>a</p>', '<embed'],
        ['<iframe>', '<iframe src="https://x"></iframe><p>a</p>', '<iframe'],
        ['<frame>', '<frameset><frame src="https://x"></frameset><p>a</p>', '<frame'],
        ['<link>', '<link rel="stylesheet" href="https://x/a.css"><p>a</p>', '<link'],
        ['javascript: link', '<a href="javascript:alert(1)">a</a>', 'javascript:'],
        ['data: link', '<a href="data:text/html,<script>x</script>">a</a>', 'data:text'],
        ['external image', '<img src="https://x/p.png" alt="p">', 'https://x'],
        ['srcset', `<img src="${PNG}" srcset="https://x/p.png 2x">`, 'srcset'],
        ['form action', '<form action="https://x"><button formaction="https://y">a</button></form>', 'https://'],
        ['password input', '<input type="password" name="p"><input name="q">', 'password'],
        ['svg external use', '<svg><use href="https://x/s.svg#a"/><image href="https://x/i.png"/></svg>', 'https://x'],
        ['svg paint url', '<svg><rect fill="url(https://x/f)"/></svg>', 'https://x'],
        ['css url', '<style>.a{background:url(https://x/p.png)}</style><p class="a">a</p>', 'https://x'],
        ['css @import', '<style>@import "https://x/y.css"; p{color:red}</style><p>a</p>', '@import'],
        ['style attribute url', '<p style="background-image:url(\'https://x/q\')">a</p>', 'https://x'],
        ['video', '<video src="https://x/v.mp4"></video><p>a</p>', '<video'],
    ];
    for (const [name, html, gone] of cases) {
        test(name, async () => {
            const out = await clean(html);
            assert.ok(!out.html.toLowerCase().includes(gone.toLowerCase()), `${name}: ${out.html}`);
            assert.ok(out.removed.length > 0, `${name}: something is reported as removed`);
        });
    }

    test('what is harmless stays: layout, classes, data-bf-* actions, data: images, svg, http links', async () => {
        const html = `<div class="bf-card"><h2>Q3</h2><button data-bf-action="more" data-bf-context='{"q":3}'>More</button>
            <img src="${PNG}" alt="logo"><a href="https://example.org/x">source</a>
            <svg viewBox="0 0 10 10"><rect width="5" height="5" fill="url(#g)"/></svg><style>.bf-card{color:var(--color-text-primary)}</style></div>`;
        const out = await clean(html);
        for (const kept of ['class="bf-card"', 'data-bf-action="more"', 'data-bf-context=', PNG, 'href="https://example.org/x"', '<svg', 'url(&quot;#g&quot;)', 'var(--color-text-primary)']) {
            assert.ok(out.html.includes(kept) || out.html.includes(kept.replace('&quot;', '"')), `kept ${kept}: ${out.html}`);
        }
        assert.deepStrictEqual(out.removed, []);
    });
});

describe('CSS', () => {
    test('url() keeps only data: images and fragments; fetching functions and escapes go', () => {
        assert.strictEqual(sanitizeVisualCss('a{b:url(https://x)}').css, 'a{b:none}');
        assert.strictEqual(sanitizeVisualCss(`a{b:url(${PNG})}`).css, `a{b:url("${PNG}")}`);
        assert.strictEqual(sanitizeVisualCss('a{b:image-set("https://x" 1x)}').css, 'a{b:none}');
        assert.strictEqual(sanitizeVisualCss('a{b:u\\72l(https://x)}').css, '');
        assert.strictEqual(sanitizeVisualCss('a{content:"\\2022"}').css, 'a{content:"\\2022"}');
        assert.strictEqual(sanitizeVisualCss('/* url(https://x) */a{}').css, 'a{}');
        assert.strictEqual(sanitizeVisualCss('@font-face{src:url(https://f/x.woff2)}').css, '@font-face{src:none}');
    });
});

describe('the person\'s own stored images are inlined, nobody else\'s', () => {
    test('own key inlined, another user\'s key and a remote picture removed; ownership decided by the image store', async () => {
        const read = [];
        const saved = { ...imageRefs.seams };
        imageRefs.seams.readAsDataUrl = async (key) => { read.push(key); return PNG; };
        imageRefs.seams.shrink = async (dataUrl) => dataUrl;
        try {
            const html = '<img src="/api/storage/file/users/u1/images/a.png"><img src="/api/storage/file/users/u2/images/b.png"><img src="https://x/c.png">';
            const turn = Object.assign(createA2uiTurn(true, () => []), { richVisuals: true });
            const out = await sanitizeVisualHtml(html, {
                budgetBytes: 200000,
                resolveImage: (ref) => imageRefs.resolveImageRef(ref, 'u1', { maxDim: 900, maxBytes: 60 * 1024 }),
            });
            assert.deepStrictEqual(read, ['users/u1/images/a.png'], 'only the own key is read from storage');
            assert.strictEqual(out.inlined, 1);
            assert.strictEqual(out.html.split(PNG).length - 1, 1);
            assert.ok(!out.html.includes('/api/storage/file/'));
            assert.ok(out.removed.some((r) => r.includes('not one of your own')));
            assert.ok(turn.richVisuals);
        } finally {
            Object.assign(imageRefs.seams, saved);
        }
    });

    test('an image that would go over the budget is left out', async () => {
        const out = await sanitizeVisualHtml('<p>x</p><img src="/api/storage/file/users/u1/a.png">', {
            budgetBytes: 100, resolveImage: async () => ({ dataUrl: `data:image/png;base64,${'A'.repeat(400)}` }),
        });
        assert.strictEqual(out.inlined, 0);
        assert.ok(out.removed.includes('image over the size budget'));
    });
});

describe('when show_visual is offered', () => {
    const on = async () => true;
    test('only with a2uiUi, a person, a tier that is not fast and the organisation\'s switch on', async () => {
        assert.strictEqual(await visual.visualToolOffered({ a2uiUi: true, tier: 'thinking', orgId: 'o', orgAllows: on }), true);
        assert.strictEqual(await visual.visualToolOffered({ a2uiUi: true, tier: 'thinking', orgId: 'o', orgAllows: async () => false }), false);
        assert.strictEqual(await visual.visualToolOffered({ a2uiUi: false, tier: 'thinking', orgId: 'o', orgAllows: on }), false);
        assert.strictEqual(await visual.visualToolOffered({ a2uiUi: true, unattended: true, tier: 'thinking', orgId: 'o', orgAllows: on }), false);
        for (const tier of ['fast', 'swarm']) {
            assert.strictEqual(await visual.visualToolOffered({ a2uiUi: true, tier, orgId: 'o', orgAllows: on }), false, tier);
        }
    });

    test('the organisation setting is off by default: no row means not offered', async () => {
        require('./richVisualsSetting.mts').forgetRichVisuals();
        const offered = await visual.visualToolOffered({
            a2uiUi: true, tier: 'standard', orgId: 'o1',
            orgAllows: (orgId) => require('./richVisualsSetting.mts').richVisualsEnabled(orgId, { getConfig: async () => null }),
        });
        assert.strictEqual(offered, false);
    });

    test('addVisualTool adds the definition once, and nothing when not offered', () => {
        const tools = [];
        assert.strictEqual(visual.addVisualTool(tools, false), false);
        assert.deepStrictEqual(tools, []);
        visual.addVisualTool(tools, true);
        visual.addVisualTool(tools, true);
        assert.deepStrictEqual(tools.map((t) => t.function.name), ['show_visual']);
        assert.strictEqual(visual.showVisualToolDef().function.name, 'show_visual');
        assert.match(visual.showVisualToolDef().function.description, /Not for a chart show_chart can draw or a table show_table can show\./);
    });

    test('an agent turn on a widgets-only tier: the widgets, no show_ui', async () => {
        const before = process.env.A2UI_WIDGETS_ONLY_TIERS;
        process.env.A2UI_WIDGETS_ONLY_TIERS = 'fast';
        try {
            const tools = [];
            assert.deepStrictEqual(await visual.offerSurfaceTools(tools, { a2uiUi: true, tier: 'fast', orgId: 'o', orgAllows: async () => true }), { _a2uiOffered: true, _richVisualsOffered: false });
            const names = tools.map((t) => t.function.name);
            assert.ok(names.includes('show_chart') && !names.includes('show_ui'));
        } finally {
            if (before === undefined) delete process.env.A2UI_WIDGETS_ONLY_TIERS; else process.env.A2UI_WIDGETS_ONLY_TIERS = before;
        }
    });

    test('an agent turn: show_ui when surfaces are drawn, show_visual on top only where rich visuals are offered', async () => {
        const on = async () => true;
        // the widget tools (show_forecast, show_table, ...) come along with show_ui; only the two surface tools matter here
        const names = (tools) => tools.map((t) => t.function.name).filter((n) => n === 'show_ui' || n === 'show_visual');
        let tools = [];
        assert.deepStrictEqual(await visual.offerSurfaceTools(tools, { a2uiUi: true, tier: 'thinking', orgId: 'o', orgAllows: on }), { _a2uiOffered: true, _richVisualsOffered: true });
        assert.deepStrictEqual(names(tools), ['show_ui', 'show_visual']);
        tools = [];
        assert.deepStrictEqual(await visual.offerSurfaceTools(tools, { a2uiUi: true, tier: 'fast', orgId: 'o', orgAllows: on }), { _a2uiOffered: true, _richVisualsOffered: false });
        assert.deepStrictEqual(names(tools), ['show_ui']);
        tools = [];
        assert.deepStrictEqual(await visual.offerSurfaceTools(tools, { a2uiUi: true, unattended: true, tier: 'thinking', orgId: 'o', orgAllows: on }), { _a2uiOffered: false, _richVisualsOffered: false });
        assert.deepStrictEqual(tools, []);
    });
});

describe('executeShowVisual', () => {
    test('refused on a turn without surfaces or without rich visuals', async () => {
        assert.ok((await visual.executeShowVisual('show_visual', { title: 't', html: '<p>x</p>' }, {})).error);
        const off = Object.assign(createA2uiTurn(true, () => []), { richVisuals: false });
        assert.ok((await visual.executeShowVisual('show_visual', { title: 't', html: '<p>x</p>' }, { a2ui: off })).error);
        const on = Object.assign(createA2uiTurn(true, () => []), { richVisuals: true });
        assert.ok((await visual.executeShowVisual('show_visual', { title: '', html: '<p>x</p>' }, { a2ui: on })).error);
        assert.ok((await visual.executeShowVisual('show_visual', { title: 't', html: '<script>x</script>' }, { a2ui: on, resolveImage: null })).error);
    });

    test('a visual becomes one HtmlFrame surface, cleaned, and the model reads what was removed', async () => {
        const turn = Object.assign(createA2uiTurn(true, () => []), { richVisuals: true });
        const out = await visual.executeShowVisual('show_visual', { title: 'Sales', html: '<h2>Q3</h2><script>x()</script>' }, { a2ui: turn, resolveImage: null });
        assert.strictEqual(out._action, 'a2ui', JSON.stringify(out));
        const root = out._messages[1].updateComponents.components[0];
        assert.deepStrictEqual([root.id, root.component, root.title], ['root', 'HtmlFrame', 'Sales']);
        assert.ok(!root.html.includes('script'));
        assert.match(out.result, /script/);
        assert.ok(Object.hasOwn(turn.getState().surfaces, out.surfaceIds[0]));
        const copy = require('./a2uiTool.mts').a2uiModelCopy(out);
        assert.ok(!JSON.stringify(copy).includes('<h2>'), 'the model never reads the markup back');
    });
});
