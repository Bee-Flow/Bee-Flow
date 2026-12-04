// @typecheck strict
'use strict';

/**
 * web_screenshot: a picture of a web page, as part of web search. The page is
 * rendered once in the shared browser (core/browser/pageScreenshot.js): no agent
 * loop and no second model, so it takes seconds and costs no tokens of its own.
 *
 *   executeWebScreenshotTool(name, args, context)   the tool call; never throws
 *   deliverScreenshot(shot, context)                one picture to the chat: shown
 *       to the person at once (`image` event), kept with the answer (stored, with an
 *       asset reference other tools can reuse, like a generated image), and put in
 *       front of the model when it can see images. browse_web delivers the pictures
 *       its agent kept the same way.
 *
 * It rides on the Web Search app (AGENT_SEARCH_APP_TOOLS in agentSearchTools.js):
 * the same switch, the same agent grants, the same search guard on its address.
 * It is only offered where a browser backend exists (integrationToolGroups.js).
 */

const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');
const { envInt } = require('../utils/envNumber.mts');
const { featureModule } = require('../core/featureModules');
const { createSlotPool } = require('../core/browser/slotPool');

const WEB_SCREENSHOT = 'web_screenshot';
/** Above this size a picture without a stored copy is not kept in the answer row as base64. */
const MAX_INLINE_KEEP_BYTES = 2 * 1024 * 1024;
/** How much of a full-page picture the model sees, in tiles of this height (CSS px, scaled to the page width). */
const MAX_MODEL_TILES = 4;

const pool = createSlotPool({
    max: envInt('BROWSER_SCREENSHOT_MAX_CONCURRENT', 3, { min: 1 }),
    maxWaitMs: 30000,
});

const WEB_SCREENSHOT_TOOLS = [
    {
        type: 'function',
        function: {
            name: WEB_SCREENSHOT,
            description: `Take a screenshot of a web page and show it in the chat: the page as a visitor sees it, rendered in a real browser (JavaScript, images, layout). The picture is shown to the user right away, stored so it can be reused (its ref works like a generated image's ref), and, when your model can see images, attached for you to look at.

Use it when the user asks for a screenshot, picture or image of a website or page, asks what a site looks like, or when the look of a page matters (layout, design, a banner, a chart, a price table as shown). For the TEXT of a page use read_url; to FIND a page first, use agent_search and then screenshot the result you need.

Options: viewport "desktop" (default, 1366 px wide), "tablet" (834 px) or "mobile" (390 px: the phone version of the site); full_page true for the whole scrolling page (cut at 12000 px) instead of the first screen; scroll_to with a phrase that is on the page (a heading, a product name) to photograph that part. Cookie banners are closed first (refused where the banner allows it). One call is one page. No logins, typing or clicks: for pages that need interaction, use browse_web.`,
            parameters: {
                type: 'object',
                properties: {
                    url: { type: 'string', description: 'Absolute http(s) URL of the page to photograph.' },
                    viewport: { type: 'string', enum: ['desktop', 'tablet', 'mobile'], description: 'Device to render for. Default desktop.' },
                    full_page: { type: 'boolean', description: 'Photograph the whole scrolling page instead of the first screen. Default false.' },
                    scroll_to: { type: 'string', description: 'Optional text on the page to scroll to before the picture is taken (ignored with full_page).' },
                    filename: { type: 'string', description: 'Optional short file name for the picture, such as nu-nl-homepage. The extension is added automatically.' },
                },
                required: ['url'],
            },
        },
    },
];

/** @param {unknown} toolName */
function isWebScreenshotTool(toolName) {
    return toolName === WEB_SCREENSHOT;
}

/**
 * @typedef {{ type: 'image_url', image_url: { url: string, detail?: string } }} ImagePart
 * @typedef {{
 *   send?: ((type: string, data: Record<string, unknown>) => void) | null,
 *   onImageGenerated?: ((image: { data: string, mimeType: string | null, url?: string, ref?: string, filename?: string }) => void) | null,
 *   onViewImage?: ((part: ImagePart, name: string) => void) | null,
 *   userId?: string | null, orgId?: string | null, conversationId?: string | null, convId?: string | null,
 *   incognito?: boolean,
 * }} DeliveryContext
 * @typedef {{ bytes: Buffer, mimeType: string, filename: string, label: string, width: number, height: number }} Shot
 * @typedef {{ filename: string, ref: string | null, imageUrl: string | null, shownToUser: boolean, seenByModel: boolean, modelSawHeight: number | null }} Delivered
 * @typedef {Parameters<typeof import('../core/tools/imageGenTool').storeImage>} StoreArgs
 */

function defaultDeps() {
    return {
        capture: (/** @type {Parameters<typeof import('../core/browser/pageScreenshot').captureUrlScreenshot>[0]} */ args) => require('../core/browser/pageScreenshot').captureUrlScreenshot(args),
        storeImage: (/** @type {StoreArgs[0]} */ image, /** @type {StoreArgs[1]} */ owner) => require('../core/tools/imageGenTool').storeImage(image, owner),
        reviewUrl: (/** @type {Buffer} */ bytes) => require('../core/media/imageReview.mts').imageReviewUrl(bytes),
        tiles: modelTiles,
        isBackendUnavailable: (/** @type {unknown} */ err) => featureModule('services/browserProvider').isBackendUnavailable(/** @type {Error & { code?: string }} */ (err)),
    };
}

/**
 * The parts of a tall picture the model gets: tiles about as tall as they are
 * wide (readable after the review downscale), top first, at most MAX_MODEL_TILES.
 * @param {Shot} shot
 * @returns {Promise<{ tiles: Buffer[], coveredHeight: number }>}
 */
async function modelTiles(shot) {
    const tileHeight = Math.max(600, Math.round(shot.width * 1.2));
    if (shot.height <= tileHeight * 1.25) return { tiles: [shot.bytes], coveredHeight: shot.height };
    const { openRaster } = require('../core/media/imageCrop.mts');
    /** @type {Buffer[]} */
    const tiles = [];
    let top = 0;
    for (; top < shot.height && tiles.length < MAX_MODEL_TILES; top += tileHeight) {
        const height = Math.min(tileHeight, shot.height - top);
        const raster = openRaster(shot.bytes).extract({ left: 0, top, width: shot.width, height });
        tiles.push(await raster.jpeg({ quality: 85 }).toBuffer());
    }
    return { tiles, coveredHeight: Math.min(top, shot.height) };
}

/**
 * Show the picture to the model, tile by tile for a tall one.
 * @param {Shot} shot @param {(part: ImagePart, name: string) => void} onViewImage @param {ReturnType<typeof defaultDeps>} d
 * @returns {Promise<number | null>} the height in px the model saw, or null
 */
async function showToModel(shot, onViewImage, d) {
    try {
        const { tiles, coveredHeight } = await d.tiles(shot);
        for (let i = 0; i < tiles.length; i += 1) {
            const url = await d.reviewUrl(tiles[i]);
            const part = tiles.length > 1 ? ` (part ${i + 1} of ${tiles.length}, top to bottom)` : '';
            onViewImage({ type: 'image_url', image_url: { url, detail: 'auto' } }, `${shot.label}${part}`);
        }
        return coveredHeight;
    } catch (err) {
        bestEffort('integrations/webScreenshotTools:showToModel', err);
        return null;
    }
}

/**
 * @param {Shot} shot
 * @param {DeliveryContext} context
 * @param {ReturnType<typeof defaultDeps>} [deps]
 * @returns {Promise<Delivered>}
 */
async function deliverScreenshot(shot, context, deps = defaultDeps()) {
    const data = shot.bytes.toString('base64');
    /** @type {{ imageUrl: string | null, ref: string | null }} */
    let stored = { imageUrl: null, ref: null };
    if (context.userId) {
        stored = await deps.storeImage({ imageBase64: data, mimeType: shot.mimeType }, {
            userId: context.userId, orgId: context.orgId || null,
            conversationId: context.conversationId || context.convId || null,
            incognito: context.incognito === true, privateOnly: true, filename: shot.filename,
        }).catch((/** @type {unknown} */ err) => { bestEffort('integrations/webScreenshotTools:store', err); return { imageUrl: null, ref: null }; });
    }
    const where = { ...(stored.imageUrl ? { url: stored.imageUrl } : {}), ...(stored.ref ? { ref: stored.ref } : {}) };
    const send = typeof context.send === 'function' ? context.send : null;
    if (send) send('image', { data, mimeType: shot.mimeType, filename: shot.filename, caption: shot.label, ...where });
    if (context.onImageGenerated && (stored.imageUrl || shot.bytes.length <= MAX_INLINE_KEEP_BYTES)) {
        context.onImageGenerated({ data, mimeType: shot.mimeType, filename: shot.filename, ...where });
    }
    const modelSawHeight = typeof context.onViewImage === 'function' ? await showToModel(shot, context.onViewImage, deps) : null;
    return {
        filename: shot.filename, ref: stored.ref, imageUrl: stored.imageUrl,
        shownToUser: !!send, seenByModel: modelSawHeight !== null, modelSawHeight,
    };
}

/**
 * A file name for the picture: the one asked for, else "screenshot-<host>".
 * @param {unknown} asked @param {string} pageUrl @param {string} mimeType
 */
function screenshotFilename(asked, pageUrl, mimeType) {
    const { imageFilename } = require('../core/media/imageFilename.mts');
    let host = '';
    try { host = new URL(pageUrl).hostname; } catch (_) { host = ''; }
    if (host.startsWith('www.')) host = host.slice(4);
    return imageFilename(asked, mimeType, `screenshot-${host.split('.').join('-') || 'page'}`);
}

/**
 * @param {Awaited<ReturnType<typeof import('../core/browser/pageScreenshot').captureUrlScreenshot>>} shot
 * @param {Delivered} delivered
 */
function resultFor(shot, delivered) {
    /** @type {Record<string, unknown>} */
    const out = {
        url: shot.finalUrl,
        title: shot.title,
        viewport: `${shot.viewport} (${shot.width} px wide)`,
        fullPage: shot.fullPage,
        size: `${shot.width}×${shot.height}`,
        cookieBanner: shot.consent.dismissed ? `closed (${shot.consent.choice === 'reject' ? 'refused' : 'accepted'})` : 'none closed',
        filename: delivered.filename,
        ref: delivered.ref,
    };
    if (shot.clipped) out.note = 'The page is taller than the picture: it was cut at 12000 px.';
    if (shot.scrolledTo === false) out.scrollTo = 'The scroll_to text was not found on the page: the picture shows the top of the page.';
    if (shot.httpStatus && shot.httpStatus >= 400) out.warning = `The page answered HTTP ${shot.httpStatus}: the picture shows that error page, not the content.`;
    out.shown = delivered.shownToUser
        ? 'The screenshot is already displayed in the chat under your reply. Do not paste its address or image markdown.'
        : 'The screenshot is stored; refer to it by its filename.';
    out.visualReview = delivered.seenByModel
        ? `The screenshot is attached to the latest message${delivered.modelSawHeight && delivered.modelSawHeight < shot.height ? ` (the top ${delivered.modelSawHeight} px)` : ''}: look at it before you answer and describe only what is visible on it.`
        : 'Your model cannot see this picture: do not describe what it shows; tell the user it is shown in the chat.';
    return out;
}

/**
 * @param {unknown} err @param {ReturnType<typeof defaultDeps>} d
 * @returns {{ error: string }}
 */
function failureFor(err, d) {
    const e = /** @type {Error & { code?: string }} */ (err);
    if (e && e.name === 'ScreenshotError') return { error: e.message };
    if (d.isBackendUnavailable(err)) {
        return { error: 'Screenshots are not available on this installation: no browser backend is running. Tell the user; an administrator can enable the browser sidecar.' };
    }
    log.warn(`[WebScreenshot] capture failed: ${e?.message || String(err)}`);
    return { error: `Could not take the screenshot: ${String(e?.message || 'unknown error').split('\n')[0].slice(0, 200)}` };
}

/**
 * @param {string} toolName
 * @param {{ url?: unknown, viewport?: unknown, full_page?: unknown, scroll_to?: unknown, filename?: unknown }} args
 * @param {DeliveryContext} [context]
 * @param {ReturnType<typeof defaultDeps>} [deps]
 */
async function executeWebScreenshotTool(toolName, args, context = {}, deps = defaultDeps()) {
    if (!isWebScreenshotTool(toolName)) return { error: `Unknown tool: ${toolName}` };
    const a = args || {};
    try {
        await pool.acquire();
    } catch (_) {
        return { error: `The browser is busy and the wait exceeded ${Math.round(pool.maxWaitMs / 1000)} s: try again shortly.` };
    }
    let shot;
    try {
        shot = await deps.capture({ url: a.url, viewport: a.viewport, fullPage: a.full_page, scrollTo: a.scroll_to });
    } catch (err) {
        return failureFor(err, deps);
    } finally {
        pool.release();
    }
    const filename = screenshotFilename(a.filename, shot.finalUrl, shot.mimeType);
    const label = `Screenshot of ${shot.finalUrl} (${shot.viewport}${shot.fullPage ? ', full page' : ''})`;
    const delivered = await deliverScreenshot({ bytes: shot.bytes, mimeType: shot.mimeType, filename, label, width: shot.width, height: shot.height }, context, deps);
    return resultFor(shot, delivered);
}

module.exports = {
    WEB_SCREENSHOT,
    WEB_SCREENSHOT_TOOLS,
    isWebScreenshotTool,
    executeWebScreenshotTool,
    deliverScreenshot,
    screenshotFilename,
    _internals: { screenshotFilename, resultFor, failureFor, modelTiles, pool },
};
