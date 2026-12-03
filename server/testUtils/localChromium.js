// @typecheck strict
'use strict';

/**
 * The document renderer's browser as a local Chromium, for the opt-in render tests (DOCUMENT_BROWSER names its
 * executable). Registers itself as the `services/browserProvider` feature module the renderer asks for by name.
 *
 *   const chromium = useLocalChromium(process.env.DOCUMENT_BROWSER);
 *   test.after(chromium.close);
 */

require('../boot/featureModules');
const { registerFeatureModules } = require('../core/featureModules');

/**
 * @param {string | undefined} executablePath
 * @returns {{ close: () => Promise<void> }}
 */
function useLocalChromium(executablePath) {
    /** @typedef {{ close(): Promise<void> }} Context */
    /** @typedef {{ newContext(): Promise<Context>, close(): Promise<void> }} Browser */
    /** @type {Browser | null} */
    let browser = null;
    /** @returns {Promise<Browser>} */
    const opened = async () => {
        browser = browser || /** @type {Browser} */ (await require('playwright').chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] }));
        return browser;
    };
    /** @param {unknown} _options @param {(context: Context) => Promise<unknown>} run */
    const withContext = async (_options, run) => {
        const context = await (await opened()).newContext();
        try { return await run(context); } finally { await context.close(); }
    };
    registerFeatureModules({ 'services/browserProvider': () => ({ withContext }) });
    return { close: async () => { if (browser) await browser.close(); } };
}

module.exports = { useLocalChromium };
