/**
 * A sealed React block in the real headless render: the screenshot draws it (the outer and the
 * inner sandboxed frame both paint in a headless browser), and what the block's code writes to
 * its console comes back as `frameLog`, not among the page's own console errors.
 *
 * Needs the runtime bundle (cd agent-hub && npm run build:runtime, copied to
 * server/vendor/app-runtime) and a local Playwright browser; skipped without either.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test services/appStudioRender.reactBlock.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const BUNDLE = path.join(__dirname, '..', 'vendor', 'app-runtime', 'app-runtime.mjs');

function localBrowser() {
    try {
        const exe = require('playwright').chromium.executablePath();
        return !!exe && fs.existsSync(exe);
    } catch {
        return false;
    }
}

const skip = !fs.existsSync(BUNDLE) ? 'no runtime bundle in vendor/app-runtime'
    : !localBrowser() ? 'no local Playwright browser' : false;

test('a sealed React block is drawn in the headless screenshot, and its console comes back as frameLog', { skip, timeout: 120_000 }, async () => {
    // No sidecar endpoint: the provider launches the local browser.
    const provider = require('./browserProvider');
    provider.__setDepsForTests({ pwtRunner: { getBrowserEndpoint: async () => null } });
    try {
        const { renderAppScreenshot } = require('./appStudioRender');
        const { emptyDefinition } = require('../appStudio/componentSpecs');
        const { buildReactBlocks } = require('../appStudio/code/reactBlockBuild.mts');
        const sharp = require('sharp');

        const def = emptyDefinition('Headless');
        def.screens[0].sections[0].children.push({
            id: 'cmp_react0001', type: 'react_block', visible: true, style: { span: 12 },
            props: { block: {
                source: 'export default function B() { console.error("from the block"); return <div style={{ height: 300, background: "#ff00ff" }}>drawn</div>; }',
            } },
        });
        await buildReactBlocks(def);
        const shot = await renderAppScreenshot({ app: null, definition: def, model: null, screenId: null, asRole: null, viewport: 'desktop' });
        assert.strictEqual(shot.ok, true, shot.reason);

        const { data, info } = await sharp(shot.png).raw().toBuffer({ resolveWithObject: true });
        let magenta = 0;
        for (let i = 0; i < data.length; i += info.channels) if (data[i] > 240 && data[i + 1] < 20 && data[i + 2] > 240) magenta += 1;
        assert.ok(magenta > 10_000, `the block's frame painted (${magenta} pixels)`);

        assert.deepStrictEqual(shot.frameLog, [{ nodeId: 'cmp_react0001', level: 'error', text: 'from the block' }]);
        assert.ok(!shot.consoleErrors.some((l) => l.includes('from the block')), 'not among the page\'s own errors');
    } finally {
        await provider.close().catch(() => undefined);
        provider.__setDepsForTests();
    }
});

test('what the browser writes in a block\'s frame (a request its content policy refused) comes back as frameLog too', { skip, timeout: 120_000 }, async () => {
    const provider = require('./browserProvider');
    provider.__setDepsForTests({ pwtRunner: { getBrowserEndpoint: async () => null } });
    try {
        const { renderAppScreenshot } = require('./appStudioRender');
        const { emptyDefinition } = require('../appStudio/componentSpecs');
        const { buildReactBlocks } = require('../appStudio/code/reactBlockBuild.mts');

        const def = emptyDefinition('Refused');
        def.screens[0].sections[0].children.push({
            id: 'cmp_react0002', type: 'react_block', visible: true, style: { span: 12 },
            props: { block: {
                source: [
                    'export default function B() {',
                    '  void fetch("https://example.invalid/data").catch(() => undefined);',
                    '  return <div><img src="https://example.invalid/pic.png" alt="" />fetching</div>;',
                    '}',
                ].join('\n'),
            } },
        });
        await buildReactBlocks(def);
        const shot = await renderAppScreenshot({ app: null, definition: def, model: null, screenId: null, asRole: null, viewport: 'desktop' });
        assert.strictEqual(shot.ok, true, shot.reason);
        const policy = shot.frameLog.filter((l) => /Content Security Policy/.test(l.text || ''));
        assert.ok(policy.length > 0, JSON.stringify(shot.frameLog));
        assert.ok(policy.some((l) => /example\.invalid/.test(l.text)), JSON.stringify(policy));
        assert.ok(!shot.consoleErrors.some((l) => /Content Security Policy/.test(l)), 'only inside the frame data, not among the page\'s own errors');

        const { frameConsoleText } = require('../appStudio/code/frameConsole.mts');
        assert.match(frameConsoleText(shot.frameLog), /<app-data source="frame_console">[\s\S]*Content Security Policy[\s\S]*<\/app-data>$/);
    } finally {
        await provider.close().catch(() => undefined);
        provider.__setDepsForTests();
    }
});
