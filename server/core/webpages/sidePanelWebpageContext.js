// @typecheck strict
/**
 * Side-panel webpage context — builds the system-prompt block describing the
 * webpage the user has open in their right-side chat panel.
 *
 * Shared between direct chat (server/routes/ai/directChat.js) and agent chat
 * (server/core/agentRuntime/contextBuilder.js) so both paths stay in sync.
 *
 * The chat client only ships the id (plus name/description hints) — we fetch
 * the latest html/css/js bytes server-side from RustFS so chat payloads stay
 * small and the AI always sees the current version. A React + MUI page keeps
 * its whole app under src/ (its three slots stay empty and are ignored), so for
 * that framework the src/ and api/ text files are read instead.
 *
 * Files that cannot be read are said to be unreadable, never "empty".
 *
 * Visibility is enforced via canReadWebpage: a viewer in the same org or a
 * shared group can read; everyone else gets nothing injected.
 */

const webpageStore = require('../../stores/webpageStore');
const userStore = require('../../stores/userStore');
const log = require('../../telemetry/log');
const { resolveFramework } = require('./frameworkModel.mts');

// Cap the per-slot length we inject. Long pages would otherwise eat the
// context window. For the full source the user opens the editor, whose own
// assistant reads every file.
const MAX_SLOT_CHARS = 6000;
// The React app's files together: a few slots' worth.
const MAX_APP_CHARS = 4 * MAX_SLOT_CHARS;
const APP_DIRS = ['src/', 'api/'];

/** @param {string} path */
function fenceFor(path) {
    if (/\.(jsx?|tsx?|mjs)$/.test(path)) return 'javascript';
    if (path.endsWith('.css')) return 'css';
    if (path.endsWith('.json')) return 'json';
    return '';
}

/**
 * The text files of a React page's app (src/, api/), within MAX_APP_CHARS.
 * Throws when a file cannot be listed or read: half an app is not the app.
 * @param {{ id: string, userId: string }} wp
 * @returns {Promise<{ shown: Array<{ path: string, text: string }>, notShown: string[] }>}
 */
async function readAppFiles(wp) {
    const metas = await webpageStore.listExtraFiles(wp.id);
    /** @type {Array<{ path: string, text: string }>} */
    const shown = [];
    /** @type {string[]} */
    const notShown = [];
    let budget = MAX_APP_CHARS;
    for (const meta of Array.isArray(metas) ? metas : []) {
        const path = meta && meta.path ? String(meta.path) : '';
        if (!path || !meta.isText || !APP_DIRS.some((d) => path.startsWith(d))) continue;
        if (budget <= 0) { notShown.push(path); continue; }
        const res = await webpageStore.readExtraFile({ webpageId: wp.id, userId: wp.userId, path });
        if (!res || typeof res.text !== 'string') throw new Error(`could not read ${path}`);
        const text = truncate(res.text, Math.min(MAX_SLOT_CHARS, budget));
        budget -= text.length;
        shown.push({ path, text });
    }
    return { shown, notShown };
}
/**
 * @param {unknown} s
 * @param {number} [max]
 */
function truncate(s, max = MAX_SLOT_CHARS) {
    if (typeof s !== 'string') return '';
    if (s.length <= max) return s;
    return s.slice(0, max) + `\n…[truncated, full file is ${s.length} chars]`;
}

/**
 * @param {{ id?: string } | null | undefined} sidePanel
 * @param {string} userId
 */
async function buildSidePanelWebpageContext(sidePanel, userId) {
    const id = sidePanel?.id;
    if (!id) return '';

    const wp = await webpageStore.getWebpageRaw(id);
    if (!wp) return '';

    // Visibility check — owner OR org/group published visibility.
    if (wp.userId !== userId) {
        try {
            const user = await userStore.getUser(userId);
            const groups = Array.isArray(user?.groups) ? user.groups
                : (() => { try { return JSON.parse(user?.groups || '[]'); } catch { return []; } })();
            const orgIds = user?.organizationId ? [user.organizationId] : [];
            if (!webpageStore.canReadWebpage(wp, userId, groups, orgIds)) return '';
        } catch (_) {
            return '';
        }
    }

    const isReact = resolveFramework(wp) === 'react-mui';
    // Pull the at-rest files from the owner's RustFS prefix: the three slots
    // of a plain page, the src/ and api/ files of a React page. Without storage
    // the slots read as empty strings, so ask whether they can be read at all.
    let files = { html: '', css: '', js: '' };
    /** @type {{ shown: Array<{ path: string, text: string }>, notShown: string[] }} */
    let app = { shown: [], notShown: [] };
    let readFailed = false;
    try {
        if (!webpageStore.slotsAreReadable()) readFailed = true;
        else if (isReact) app = await readAppFiles(wp);
        else files = await webpageStore.readAllSlots(wp.userId, wp.id);
    } catch (e) {
        // Reading can fail (RustFS offline, etc.) — surface only metadata
        // so the model still knows which page the user is looking at.
        readFailed = true;
        log.warn('[sidePanelWebpageContext] reading the page files failed:', /** @type {Error} */ (e).message);
    }

    const lines = [];
    lines.push('\n\n[OPEN WEBPAGE IN SIDE PANEL]');
    lines.push(`The user is currently viewing this webpage in their right-side panel — they can see it next to the chat.`);
    lines.push(`- Name: ${wp.name || 'Untitled webpage'}`);
    lines.push(`- Webpage ID: ${wp.id}`);
    if (wp.description) lines.push(`- Description: ${wp.description}`);
    lines.push(`- Editor URL: ${require('../../utils/appPaths').webpageEditorPath(wp.id)}`);
    if (isReact) {
        lines.push(`When the user says "this page", "deze pagina", "the webpage I have open", or similar, they mean this one. Do not invent content that isn't on the page.`);
        lines.push(`This is a React + Material UI page. index.html, style.css and script.js are not used; the whole app lives in its src/ files. The webpage file tools in this chat only read and write index.html/style.css/script.js, which this page ignores, so do not edit those. For changes, point the user to the editor URL above, where the page's own assistant changes the src/ files.`);
    } else {
        lines.push(`When the user says "this page", "deze pagina", "the webpage I have open", or similar, they mean this one. Use webpage tools (if available) to modify it, or point them to the editor URL for manual edits. Do not invent content that isn't on the page.`);
    }

    if (readFailed) {
        lines.push(`\n(The page's files could not be loaded right now. Do not assume the page is empty and do not describe its content; tell the user you cannot read it at the moment.)`);
        return lines.join('\n');
    }
    if (isReact) {
        for (const f of app.shown) lines.push(`\n--- ${f.path} ---\n\`\`\`${fenceFor(f.path)}\n${f.text}\n\`\`\``);
        if (app.notShown.length) lines.push(`\n(Not shown, to keep this short: ${app.notShown.join(', ')}.)`);
        if (!app.shown.length && !app.notShown.length) lines.push(`\n(The React app has no src/ files yet.)`);
        return lines.join('\n');
    }
    const html = truncate(files.html);
    const css = truncate(files.css);
    const js = truncate(files.js);
    if (html) lines.push(`\n--- index.html ---\n\`\`\`html\n${html}\n\`\`\``);
    if (css)  lines.push(`\n--- style.css ---\n\`\`\`css\n${css}\n\`\`\``);
    if (js)   lines.push(`\n--- script.js ---\n\`\`\`javascript\n${js}\n\`\`\``);
    if (!html && !css && !js) {
        lines.push(`\n(The page has no html/css/js content yet — it's empty.)`);
    }
    return lines.join('\n');
}

module.exports = { buildSidePanelWebpageContext };
