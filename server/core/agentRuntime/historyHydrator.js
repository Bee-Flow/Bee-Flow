// @typecheck
/**
 * History Hydrator — rebuild multimodal content from persisted attachments
 *
 * Why this exists:
 *   When a user uploads an image, the image_url content block is only injected
 *   into the live message at send-time (see attachmentProcessor.js). The turn
 *   is persisted with `content: "<plain text>"` and a sidecar
 *   `attachments: [{ storageKey, url, type, name }]` on the message's meta_json.
 *   On subsequent turns the image is therefore invisible to the LLM unless we
 *   rebuild the multimodal content array from the sidecar.
 *
 * Invariant:
 *   RustFS temp URLs live 900 s. This hydrator refreshes them on every turn,
 *   so a paused conversation can still show historical images. Do not weaken
 *   the refresh unless generateTempDownloadUrl's TTL is raised to conversation
 *   lifetime.
 *
 * Scope:
 *   Operates on every message EXCEPT the last. The last (current) user message
 *   is handled by processAttachments() at send-time with live upload data.
 */
const log = require('../../telemetry/log');
const { isPersistedSidecar } = require('../conversation/historyMerge');
const { envInt } = require('../../utils/envNumber.mts');
const { loadExtractedTextCached, MIDDLE_MARKER_OPEN } = require('../documents/extractedTextStore');
const { mayReadKey, READ_FILE_TOOL_NAME } = require('../documents/chatFiles.mts');
const { historyStub, collapseEarlierFileReads } = require('../documents/chatFilesPrompt.mts');

function isTempStorageUrl(url) {
    return typeof url === 'string' && url.includes('/api/storage/tmp/');
}

/**
 * Whether a storage key may be signed for this caller: a key under the
 * caller's own users/<id>/ prefix, or one from a stored conversation sidecar
 * (historyMerge.markPersistedSidecars). A key from anywhere else is not.
 * @param {unknown} key
 * @param {string | null} userId
 * @param {boolean} persisted
 */
function maySignKey(key, userId, persisted) {
    if (typeof key !== 'string' || !key) return false;
    if (persisted) return true;
    return !!userId && key.startsWith(`users/${userId}/`);
}

/**
 * The storage key a temp URL names, when this caller may have it re-signed:
 * a currently valid signature (we issued it), or the caller's own key.
 * @param {string} url
 * @param {string | null} userId
 */
function keyFromTempUrl(url, userId) {
    const { resolveTempDownloadKey } = require('../../utils/tempDownloadUrl');
    const verified = resolveTempDownloadKey(url);
    if (verified) return verified;
    try {
        const key = new URL(url, 'http://internal.invalid').searchParams.get('key');
        return maySignKey(key, userId, false) ? key : null;
    } catch {
        return null;
    }
}

/**
 * @param {string | null} url
 * @param {string | null} storageKey  only a key maySignKey accepted
 * @param {string | null} [userId]
 */
function refreshTempUrl(url, storageKey, userId = null) {
    try {
        const { generateTempDownloadUrl } = require('../../utils/tempDownloadUrl');
        if (storageKey) return generateTempDownloadUrl(storageKey, 900);
        if (url && isTempStorageUrl(url)) {
            const key = keyFromTempUrl(url, userId);
            if (key) return generateTempDownloadUrl(key, 900);
        }
    } catch (e) {
        log.warn(`[HistoryHydrator] Failed to refresh temp URL: ${/** @type {Error} */ (e).message}`);
    }
    return null;
}

/**
 * Rebuild a message whose content blocks may contain stale image_url parts
 * (base64 or expired temp URLs). Mirrors the previous inline refresh block.
 */
function refreshExistingContentArray(content, userId) {
    return content.map(part => {
        if (part.type !== 'image_url') return part;
        const url = part.image_url?.url || '';

        // Strip base64 from history — blows up context and is already uploaded
        // (processAttachments prefers RustFS). Persisted attachment sidecars
        // hold the durable URL; this path is a defensive fallback.
        if (url.startsWith('data:')) {
            return { type: 'text', text: '[Previously attached image]' };
        }

        if (isTempStorageUrl(url)) {
            const fresh = refreshTempUrl(url, null, userId);
            if (fresh) {
                return { type: 'image_url', image_url: { url: fresh, detail: 'auto' } };
            }
            return { type: 'text', text: '[Previously attached image]' };
        }

        // External URL (unknown origin) — leave alone
        return part;
    });
}

// Per-attachment cap on an inline sidecar text (older rows could carry more
// than the 8k the store keeps inline today).
const REINJECT_MAX_CHARS = 30_000;

// How many characters of full file text a turn's history may carry, newest
// file first. Files beyond it replay their start and end, and the model reads
// the rest with read_file (core/documents/chatFiles.mts). 0 = no limit. Only
// for a model without tools: one that has them reads earlier files on demand.
const HISTORY_FILE_CHARS = envInt('CHAT_FILE_HISTORY_CHARS', 160_000, { min: 0 });

/** @param {{ type?: unknown }} att */
const isImageAttachment = (att) => typeof att.type === 'string' && att.type.startsWith('image/');

/**
 * Whether an attachment carries anything at all beyond its name and type. A
 * bare `{ name, type }` is a file that never reached the server (its turn
 * failed before processing): announcing it would tell the model about a file
 * it cannot read, so it is left out.
 * @param {Record<string, unknown>} att
 */
function hasSidecar(att) {
    return !!(att.extractedText || att.extractionKey || att.url || att.storageKey || att.content);
}

/**
 * The note where part of a file is left out, true to what the model can do:
 * read the rest with the tool when the full text is stored and readable and
 * the turn offers tools, else only that it is not shown.
 * @param {string} name
 * @param {boolean} readable
 * @param {boolean} [tools]  the turn offers the file tools
 */
function leftOutNote(name, readable, tools = true) {
    if (readable && !tools) return `[…the middle of ${name} is not shown here.]`;
    return readable
        ? `[…the middle of ${name} is not shown here. To read it, call ${READ_FILE_TOOL_NAME} with name "${name}" and a query or pages.]`
        : `[…the middle of ${name} was not kept.]`;
}

/**
 * Replace the store's marker line (today's form, and the older one that named
 * a storage key) with the note. String operations only: the text came from a
 * stored row or a request body.
 * @param {string} text
 * @param {string} note
 */
function replaceMiddleMarker(text, note) {
    const at = text.indexOf(MIDDLE_MARKER_OPEN);
    if (at === -1) return text;
    const lineEnd = text.indexOf('\n', at);
    return `${text.slice(0, at)}${note}${lineEnd === -1 ? '' : text.slice(lineEnd)}`;
}

/**
 * @param {Record<string, any>} att
 * @param {string} name
 * @param {{ fullText?: string, readable: boolean, tools: boolean }} replay
 */
function emitExtractedText(att, name, { fullText, readable, tools }) {
    if (typeof fullText === 'string' && fullText) return { type: 'text', text: fullText };
    const raw = typeof att.extractedText === 'string' ? att.extractedText : '';
    if (!raw) return null;
    const note = leftOutNote(name, readable, tools);
    const text = replaceMiddleMarker(raw, note);
    if (text.length <= REINJECT_MAX_CHARS) return { type: 'text', text };
    return { type: 'text', text: `${text.slice(0, REINJECT_MAX_CHARS - 200)}\n\n${note}` };
}

/**
 * Build image_url / text blocks for a list of persisted attachments.
 *
 * If an attachment carries `extractedText` from its original turn, we
 * re-inject it instead of the bare `[… previously attached]` placeholder; when
 * the full text was loaded for this turn (`fullTexts`), that goes in instead.
 * @param {Array<Record<string, any>>} attachments
 * @param {string | null} userId
 * @param {Map<unknown, string>} [fullTexts]
 * @param {{ tools?: boolean }} [opts]  `tools`: the turn offers the file tools
 */
async function attachmentsToContentBlocks(attachments, userId, fullTexts = new Map(), { tools = true } = {}) {
    const blocks = [];
    for (const att of attachments || []) {
        if (!att || typeof att !== 'object' || !hasSidecar(att)) continue;
        const type = att.type || '';
        const name = att.name || 'file';
        const replay = {
            fullText: fullTexts.get(att),
            readable: mayReadKey(att.extractionKey, userId, isPersistedSidecar(att)),
            tools,
        };

        if (type.startsWith('image/')) {
            /** @type {string | null} */
            let url = null;
            if (att.storageKey) {
                url = maySignKey(att.storageKey, userId, isPersistedSidecar(att))
                    ? refreshTempUrl(null, att.storageKey) : null;
            } else if (isTempStorageUrl(att.url)) {
                url = refreshTempUrl(att.url, null, userId);
            } else if (att.url) {
                url = att.url;
            } else if (att.content && userId) {
                // Last-resort lazy upload for base64 content that never made
                // it into RustFS (e.g. pre-RustFS conversations).
                try {
                    const { uploadImageForInference } = require('./attachmentKinds');
                    url = await uploadImageForInference(att.content, type, userId, name);
                } catch (e) {
                    log.warn(`[HistoryHydrator] Lazy upload failed for ${log.nameForLog(name)}: ${/** @type {Error} */ (e).message}`);
                }
            }

            if (url) {
                blocks.push({ type: 'image_url', image_url: { url, detail: 'auto' } });
            } else {
                const reinjected = emitExtractedText(att, name, replay);
                blocks.push(reinjected || { type: 'text', text: `[Image previously attached: ${name}]` });
            }
        } else {
            // PDF / DOCX / XLSX / Drive / generic — prefer the persisted
            // extracted text from the original turn. Falls back to a typed
            // placeholder so the model still sees that a file exists.
            const reinjected = emitExtractedText(att, name, replay);
            if (reinjected) {
                blocks.push(reinjected);
            } else if (type.includes('pdf')) {
                blocks.push({ type: 'text', text: `[PDF previously attached: ${name}]` });
            } else {
                blocks.push({ type: 'text', text: `[File previously attached: ${name}]` });
            }
        }
    }
    return blocks;
}

/**
 * On-demand mode: one line per earlier attachment where it was attached; the
 * turn lists the files once and the model reads them with read_file /
 * view_image (core/documents/chatFiles.mts).
 * @param {Array<Record<string, any>>} attachments
 */
function attachmentStubs(attachments) {
    const blocks = [];
    for (const att of attachments || []) {
        if (!att || typeof att !== 'object' || !hasSidecar(att)) continue;
        blocks.push({ type: 'text', text: historyStub(att.name || 'file', att.type) });
    }
    return blocks;
}

/**
 * The history's attachments, newest first.
 * @param {Array<Record<string, any>>} messages
 * @param {number} end
 */
function newestAttachmentsFirst(messages, end) {
    /** @type {Array<Record<string, any>>} */
    const out = [];
    for (let i = end - 1; i >= 0; i--) {
        const atts = Array.isArray(messages[i]?.attachments) ? messages[i].attachments : [];
        for (let j = atts.length - 1; j >= 0; j--) {
            if (atts[j] && typeof atts[j] === 'object') out.push(atts[j]);
        }
    }
    return out;
}

/**
 * The stored full text of a file, or null (never an image, never a key this
 * person may not read, never a throw).
 * @param {Record<string, any>} att
 * @param {string | null} userId
 * @param {(key: string) => Promise<string | null>} load
 */
async function loadReadableText(att, userId, load) {
    if (isImageAttachment(att) || !mayReadKey(att.extractionKey, userId, isPersistedSidecar(att))) return null;
    try {
        return await load(att.extractionKey);
    } catch (e) {
        log.warn(`[HistoryHydrator] Full text of ${log.nameForLog(att.name)} not loaded: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * The full texts this turn replays: newest file first, while they fit the
 * history budget. Only keys this person may read (maySignKey's rule).
 * @param {Array<Record<string, any>>} messages
 * @param {number} end  messages[0..end) are history
 * @param {string | null} userId
 * @param {{ budget?: number, load?: (key: string) => Promise<string | null> }} [opts]
 * @returns {Promise<Map<unknown, string>>}
 */
async function planFullTexts(messages, end, userId, opts = {}) {
    /** @type {Map<unknown, string>} */
    const plan = new Map();
    const budget = opts.budget ?? HISTORY_FILE_CHARS;
    let remaining = budget === 0 ? Infinity : budget;
    const load = opts.load || loadExtractedTextCached;
    for (const att of newestAttachmentsFirst(messages, end)) {
        if (remaining <= 0) break;
        const text = await loadReadableText(att, userId, load);
        if (typeof text === 'string' && text && text.length <= remaining) {
            plan.set(att, text);
            remaining -= text.length;
        }
    }
    return plan;
}

/**
 * Hydrate persisted attachments into message content arrays and refresh any
 * stale image URLs in existing content blocks.
 *
 * Mutates and returns the input array so existing call sites keep their
 * reference.
 *
 * By default skips the last message — callers appending the current user turn
 * after loading history (agent runtime) rely on this to avoid clobbering the
 * live turn's content while processAttachments() handles it separately.
 * Callers that hydrate *before* appending the current turn (direct chat) can
 * pass `skipLast: false` to hydrate every message.
 *
 * On demand (`filesOnDemand`, a model that takes tools): earlier files and
 * images are NOT replayed. Each leaves one stub line where it was attached,
 * the turn lists them ("Files in this conversation") and the model reads
 * what it needs with read_file / view_image; an earlier read's tool result
 * becomes a short note too. Without it (a model without tools) the full texts
 * come back within the budget, as before.
 *
 * @param {Array}   messages - Message array being built for the LLM
 * @param {{ userId?: string | null, skipLast?: boolean, fileBudget?: number, loadText?: (key: string) => Promise<string | null>, filesOnDemand?: boolean }} [opts]
 *   `userId`: Needed for lazy base64→RustFS fallback and to read stored file
 *   texts; `skipLast`: Leave the final message alone (default true);
 *   `fileBudget` / `loadText`: the full-text budget and loader (tests);
 *   `filesOnDemand`: stubs instead of file content (see above)
 * @returns {Promise<Array>} the same `messages` array (mutated)
 */
async function hydrateHistoryAttachments(messages, opts = {}) {
    if (!Array.isArray(messages) || messages.length < 1) return messages;

    const userId = opts.userId || null;
    const skipLast = opts.skipLast !== false;
    const end = skipLast ? messages.length - 1 : messages.length;
    if (end < 1) return messages;

    const onDemand = opts.filesOnDemand === true;
    if (onDemand) collapseEarlierFileReads(messages, end);
    const fullTexts = onDemand ? new Map() : await planFullTexts(messages, end, userId, { budget: opts.fileBudget, load: opts.loadText });
    const imageHistory = require('../media/imageHistory.mts');
    for (let i = 0; i < end; i++) {
        let msg = messages[i];
        if (!msg || typeof msg !== 'object') continue;
        // A generated image of an earlier turn: the AI reads its reference, so it can reuse it.
        if (imageHistory.needsImageReferences(msg)) {
            msg = { ...msg, content: imageHistory.withImageReferences(msg.content, msg.images) };
            messages[i] = msg;
        }

        const hasSidecarAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
        const contentIsArray = Array.isArray(msg.content);
        const hasImageBlocks = contentIsArray && msg.content.some(p => p?.type === 'image_url');

        if (!hasSidecarAttachments && !hasImageBlocks) continue;

        // Start with the existing content (refreshed if it already has image blocks)
        let content;
        if (contentIsArray) {
            content = hasImageBlocks ? refreshExistingContentArray(msg.content, userId) : msg.content.slice();
        } else if (typeof msg.content === 'string' && msg.content.length > 0) {
            content = [{ type: 'text', text: msg.content }];
        } else {
            content = [];
        }

        // Rehydrate sidecar attachments into the content array, but only if
        // their image_url isn't already present (avoids double-inserting
        // when a legacy message happens to carry both).
        if (hasSidecarAttachments) {
            const existingUrls = new Set(
                content
                    .filter(p => p?.type === 'image_url')
                    .map(p => p.image_url?.url)
                    .filter(Boolean)
            );

            const blocks = onDemand
                ? attachmentStubs(msg.attachments)
                : await attachmentsToContentBlocks(msg.attachments, userId, fullTexts, { tools: opts.filesOnDemand !== false });
            for (const block of blocks) {
                if (block.type === 'image_url' && existingUrls.has(block.image_url?.url)) continue;
                content.push(block);
            }
        }

        messages[i] = { ...msg, content };
    }

    return messages;
}

module.exports = { hydrateHistoryAttachments };
