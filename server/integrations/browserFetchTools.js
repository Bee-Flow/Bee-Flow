// @typecheck
/**
 * Browse Web Tool — an interactive headless browser the model can drive to
 * read/interact with live web pages (JS-rendered SPAs, dashboards, multi-page
 * research, cookie walls) and answer the user's task.
 *
 * Backed by services/browserAgentDriver.js (an inner pw_* tool-use loop over
 * the shared, network-isolated bf-browser container). While it runs, it streams
 * browser_session_start/queued/frame/action/end events over the chat SSE `send`
 * so the UI shows a live preview.
 *
 * Concurrency: the shared browser container has finite capacity, so calls are
 * capped at BROWSER_FETCH_MAX_CONCURRENT in-flight sessions per server process;
 * additional calls queue (FIFO, core/browser/slotPool.js) instead of being
 * rejected, up to BROWSER_FETCH_MAX_QUEUE_WAIT_MS. web_screenshot has a pool of
 * its own, so a quick picture never waits behind a long browse.
 *
 * Screenshots the agent kept for the person (pw_screenshot keep:true) reach the
 * chat the way web_screenshot's do (webScreenshotTools.deliverScreenshot): shown
 * at once, stored with the answer, and put in front of the chat model when it
 * can see images.
 */

const crypto = require('crypto');
const log = require('../telemetry/log');
const { envInt } = require('../utils/envNumber.mts');
const { createSlotPool } = require('../core/browser/slotPool');

const pool = createSlotPool({
    max: envInt('BROWSER_FETCH_MAX_CONCURRENT', 4, { min: 1 }),
    maxWaitMs: envInt('BROWSER_FETCH_MAX_QUEUE_WAIT_MS', 45000, { min: 0 }),
});

/**
 * Tool definitions in OpenAI function-calling format.
 */
const BROWSE_WEB_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'browse_web',
            description: `Open and read (or interact with) live web pages in a real headless browser that runs JavaScript, then answer the user's task from what you actually see.

Use browse_web whenever:
• The user gives you a specific URL AND it needs a real browser (JS-rendered, login, cookie wall, clicks). For a plain page with a URL, read_url is lighter and returns the full text (with its find parameter for one article or paragraph); use browse_web when read_url comes back empty or blocked. Do NOT use agent_search for a URL you already have.
• A task needs live/current page content, a JS-rendered page (SPA/dashboard), clicking through a cookie wall, expanding sections, following links, or reading across several pages.
• The URL is a PDF that read_url could not read — browse_web reads its text securely.
• The user wants a screenshot of a page that first needs clicks, a search or a form (the agent can take up to 3 pictures and they are shown in the chat). For a plain screenshot of a URL, web_screenshot is faster.

Cookie banners are handled automatically. Use agent_search (not this) only to DISCOVER pages when you have no URL. Once agent_search gives you a promising URL, read it with read_url; open it with browse_web only when the page needs a real browser.

This drives a shared, capacity-limited browser and takes 30 to 120 seconds (it navigates and reads step by step) — call it once with a clear task, not repeatedly. It is for pages that need clicking, signing in or filling in, or when the user asks you to open a browser; never use it to read an article or to look something up: agent_search and read_url do that.`,
            parameters: {
                type: 'object',
                properties: {
                    task: {
                        type: 'string',
                        description: 'What to read, find, or do on the page(s) — e.g. "read this article and summarize what it says about X", "find the pricing on this site", "search the catalogue for X and take a screenshot of the result".',
                    },
                    url: {
                        type: 'string',
                        description: 'Optional absolute http(s) URL to open first. Provide it whenever you have a specific page in mind.',
                    },
                },
                required: ['task'],
            },
        },
    },
];

/**
 * @param {string} toolName
 */
function isBrowseWebTool(toolName) {
    return toolName === 'browse_web';
}

/**
 * @typedef {import('../services/browserAgentTools').KeptShot} KeptShot
 * @typedef {import('./webScreenshotTools').DeliveryContext} DeliveryContext
 * @typedef {DeliveryContext & { allowedHosts?: string[] | null, isCancelled?: (() => boolean) | null, maxSteps?: number | null, keepShots?: boolean }} BrowseContext
 */

/**
 * Whether the caller has a chat to show a kept screenshot in.
 * @param {BrowseContext} context
 */
function canShowShots(context) {
    if (context.keepShots === false) return false;
    return typeof context.send === 'function' || typeof context.onImageGenerated === 'function';
}

/**
 * Hand the screenshots the agent kept to the chat. Answers a line for the
 * model per picture, or '' when there was nothing to deliver. A caller with
 * nowhere to show them (`keepShots: false`, an App Studio browse step, whose
 * stream carries only the live browser) gets none: nothing is stored in the
 * owner's library and the answer claims no picture.
 * @param {KeptShot[] | undefined} shots
 * @param {BrowseContext} context
 * @returns {Promise<string>}
 */
async function deliverKeptShots(shots, context) {
    if (!Array.isArray(shots) || shots.length === 0 || !canShowShots(context)) return '';
    const { deliverScreenshot, screenshotFilename } = require('./webScreenshotTools');
    const used = new Set();
    const lines = [];
    for (const shot of shots) {
        let filename = screenshotFilename(shot.caption || null, shot.url, shot.mimeType);
        for (let n = 2; used.has(filename); n += 1) filename = screenshotFilename(`${shot.caption || 'screenshot'}-${n}`, shot.url, shot.mimeType);
        used.add(filename);
        const label = shot.caption ? `${shot.caption} (${shot.url})` : `Screenshot of ${shot.url}${shot.fullPage ? ' (full page)' : ''}`;
        try {
            const delivered = await deliverScreenshot({ bytes: shot.bytes, mimeType: shot.mimeType, filename, label, width: shot.width, height: shot.height }, context);
            lines.push(`- ${filename}${delivered.ref ? ` (ref ${delivered.ref})` : ''}: ${label}${delivered.seenByModel ? ', attached for you to look at' : ''}`);
        } catch (err) {
            log.warn(`[BrowseWeb] could not deliver a screenshot: ${/** @type {Error} */ (err).message}`);
        }
    }
    if (lines.length === 0) return '';
    return `**Screenshots shown in the chat:**\n${lines.join('\n')}\n(They are already displayed under your reply: do not paste their address or image markdown.)`;
}

/**
 * The answer for the model, from the driver's result and the screenshot note.
 * @param {{ status: string, answer?: string, visitedUrls?: string[], steps?: number, error?: string }} result
 * @param {string} shotsNote
 */
function answerFor(result, shotsNote) {
    if (result.status === 'error') {
        return `Could not complete the browse task: ${result.error || 'unknown error'}.`;
    }
    const answer = (result.answer || '').trim();
    if ((result.status === 'empty' || answer.length < 20) && !shotsNote) {
        return `The page(s) loaded but produced almost no readable content for this task (they may need a login, show a CAPTCHA, or block automated browsers). Do not fabricate an answer.`;
    }
    const sources = (result.visitedUrls || []).length
        ? `\n\n---\n**Pages read:**\n${(result.visitedUrls || []).map(u => `- ${u}`).join('\n')}`
        : '';
    const shots = shotsNote ? `\n\n${shotsNote}` : '';
    const trailer = result.status === 'timeout'
        ? `\n\n> Note: the browser stopped at its time limit after ${result.steps} steps — this may be partial.`
        : '';
    return `${answer || '(No text was gathered.)'}${sources}${shots}${trailer}\n\n> Read live via a headless browser. Only the content above was actually on the page(s).`;
}

/**
 * @param {string} toolName
 * @param {{ task?: string, url?: string }} args
 * @param {BrowseContext} [context]
 *   `allowedHosts` confines navigation (App Studio's per-app domain allowlist; chat passes
 *   nothing and stays open); `isCancelled` is the client-disconnect hook, which ends the
 *   browse at the next step boundary and frees the slot; `maxSteps` the per-call step cap.
 *   The delivery fields (send, onImageGenerated, onViewImage, conversationId, incognito)
 *   carry kept screenshots to the chat; `keepShots: false` says there is no chat to show them in.
 */
async function executeBrowseWebTool(toolName, args, context = {}) {
    if (!isBrowseWebTool(toolName)) {
        return { error: `Unknown tool: ${toolName}` };
    }
    const { userId = null, orgId = null, allowedHosts = null, isCancelled = null, maxSteps = null } = context;
    const send = typeof context.send === 'function' ? context.send : null;
    const task = (args?.task || '').trim();
    const url = (args?.url || '').trim() || null;
    if (!task && !url) return { error: 'task is required' };

    const sessionId = crypto.randomUUID();
    if (pool.busy() && send) {
        send('browser_session_queued', { sessionId, url, task, queuePosition: pool.waiting() + 1 });
    }

    try {
        await pool.acquire();
    } catch (err) {
        return `The browser is at capacity and the wait exceeded ${Math.round(pool.maxWaitMs / 1000)}s — try again shortly, or use agent_search if the content doesn't require a live browser.`;
    }

    /** @type {Awaited<ReturnType<typeof import('../services/browserAgentDriver').runBrowseTask>> | null} */
    let result = null;
    try {
        if (send) send('browser_session_start', { sessionId, url, task });

        const { runBrowseTask } = require('../services/browserAgentDriver');
        result = await runBrowseTask({
            task,
            startUrl: url,
            userId,
            orgId,
            onFrame: send ? (/** @type {string} */ b64, /** @type {string} */ pageUrl) => send('browser_frame', { sessionId, b64, url: pageUrl }) : null,
            onAction: send ? (/** @type {Record<string, unknown>} */ a) => send('browser_action', { sessionId, ...a }) : null,
            isCancelled,
            allowedHosts,
            maxSteps,
        });
    } catch (err) {
        log.error(`[BrowseWeb] Failed task (${url || 'no url'}): ${/** @type {Error} */ (err).message}`);
        return `Could not complete the browse task: ${/** @type {Error} */ (err).message}.`;
    } finally {
        if (send) send('browser_session_end', { sessionId });
        pool.release();
    }
    const shotsNote = result.status === 'error' ? '' : await deliverKeptShots(result.screenshots, context);
    return answerFor(result, shotsNote);
}

module.exports = {
    BROWSE_WEB_TOOLS,
    isBrowseWebTool,
    executeBrowseWebTool,
};
