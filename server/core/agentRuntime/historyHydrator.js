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

// Per-attachment cap when re-injecting persisted extracted text into history.
// 30k chars ≈ 7-8k tokens — generous enough to fully restore a typical PDF or
// DOCX, but small enough that 3-4 attachments don't blow the context window.
// Larger attachments are tail-truncated with a marker so the model knows the
// rest is recoverable via the storageKey/extractionKey.
const REINJECT_MAX_CHARS = 30_000;

function emitExtractedText(att, name) {
    const raw = typeof att.extractedText === 'string' ? att.extractedText : '';
    if (!raw) return null;
    if (raw.length <= REINJECT_MAX_CHARS) {
        return { type: 'text', text: raw };
    }
    const head = raw.slice(0, REINJECT_MAX_CHARS - 200);
    const ref = att.extractionKey ? ` storageKey=${att.extractionKey}` : (att.storageKey ? ` storageKey=${att.storageKey}` : '');
    return {
        type: 'text',
        text: `${head}\n\n[…${name} truncated for replay; full text available on demand${ref}]`,
    };
}

/**
 * Build image_url / text blocks for a list of persisted attachments.
 * Skips attachments without a recoverable URL.
 *
 * If an attachment carries `extractedText` from its original turn, we
 * re-inject it instead of the bare `[… previously attached]` placeholder.
 * This is the load-bearing fix for "AI forgot the file": placeholders never
 * gave the model anything to reason about; the persisted text does.
 */
async function attachmentsToContentBlocks(attachments, userId) {
    const blocks = [];
    for (const att of attachments || []) {
        const type = att.type || '';
        const name = att.name || 'file';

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
                const reinjected = emitExtractedText(att, name);
                blocks.push(reinjected || { type: 'text', text: `[Image previously attached: ${name}]` });
            }
        } else {
            // PDF / DOCX / XLSX / Drive / generic — prefer the persisted
            // extracted text from the original turn. Falls back to a typed
            // placeholder so the model still sees that a file exists.
            const reinjected = emitExtractedText(att, name);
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
 * @param {Array}   messages - Message array being built for the LLM
 * @param {{ userId?: string, skipLast?: boolean }} [opts] `userId`: Needed for lazy base64→RustFS
 *   fallback; `skipLast`: Leave the final message alone (default true)
 * @returns {Promise<Array>} the same `messages` array (mutated)
 */
async function hydrateHistoryAttachments(messages, opts = {}) {
    if (!Array.isArray(messages) || messages.length < 1) return messages;

    const userId = opts.userId || null;
    const skipLast = opts.skipLast !== false;
    const end = skipLast ? messages.length - 1 : messages.length;
    if (end < 1) return messages;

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

            const blocks = await attachmentsToContentBlocks(msg.attachments, userId);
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
