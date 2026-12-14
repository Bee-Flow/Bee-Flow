// @typecheck strict
/**
 * Direct Chat: what the chat could read of a file, for the files that are not
 * a known document format, and the honest notes for the ones it could not.
 *
 *   - readState / READ_STATES: the `read` a sidecar carries for the member's
 *     file chip (agent-hub MessageAttachments).
 *   - pushScanPages: a scan without text, shown as pictures in its own turn
 *     and transcribed once by the turn's vision model, so later turns can
 *     still read it (core/documents/scanTranscript.mts).
 *   - pushUnreadable / handleGenericFile: a file nothing here can read leaves
 *     a plain note in the turn and on its sidecar.
 *   - handleExtractable: any other upload (a composer .txt / .md / .json is a
 *     data: URL) through the extractor the agent path uses.
 *   - handleStoredSidecar: a stored sidecar sent back without content (retry
 *     or edit after a reload) stays on the turn.
 */

const log = require('../../../telemetry/log');
const { base64Of, safeName, uniquePrefix, uploadOriginal } = require('./attachmentUpload');

/** @typedef {import('../../../routes/ai/directChat/attachmentFormats').AttachmentCtx} AttachmentCtx */
/** @typedef {import('../../../routes/ai/directChat/attachmentFormats').ChatAttachment} ChatAttachment */
/** @typedef {import('../../../routes/ai/directChat/attachmentFormats').StoredSidecar} StoredSidecar */

/**
 * What the chat could take from a file, for the member's file chip:
 *   read        the text was read (pages when known)
 *   scan        a scan, read from its pictures (the text is kept)
 *   pictures    a scan shown as pictures in its own turn only (no text kept)
 *   unreadable  nothing could be read
 * @typedef {{ state: 'read' | 'scan' | 'pictures' | 'unreadable', pages?: number }} ReadState
 */

/**
 * @param {ReadState['state']} state
 * @param {unknown} [pages]
 * @returns {ReadState}
 */
function readState(state, pages) {
    return typeof pages === 'number' && pages > 0 ? { state, pages } : { state };
}

/**
 * The note a file that could not be read leaves, in the turn and on its
 * sidecar: plain, so the model tells the person instead of guessing.
 * @param {string} name
 */
const unreadableNote = (name) => `[${name}: the content of this file could not be read, so it is not available here. If the person asks about it, say that you cannot see what is in it.]`;

/**
 * The provider of this turn, for the one transcription call of a scan.
 * @param {AttachmentCtx} ctx
 */
function visionProviderOf(ctx) {
    const { adapter, modelId, config } = ctx;
    if (!adapter || !modelId || typeof (/** @type {{ chat?: unknown }} */ (adapter)).chat !== 'function') return null;
    return /** @type {import('../../../core/documents/scanTranscript.mts').VisionProvider} */ (/** @type {unknown} */ ({
        adapter, modelId, apiKey: config?.apiKey || '', apiUrl: String(config?.url || '').replace(/\/+$/, ''),
    }));
}

/**
 * Vision fallback for a scan: the page pictures go into this turn, and the
 * model of this turn writes their text out once, so later turns can still
 * read the scan (core/documents/scanTranscript.mts). The transcript passes the
 * Privacy Shield like any extracted text.
 * @param {ChatAttachment} att
 * @param {{ images: Array<{ mimeType: string, base64: string }>, meta?: { renderedPages?: number, numPages?: number } }} result
 * @param {string | null} url
 * @param {AttachmentCtx} ctx
 */
async function pushScanPages(att, result, url, ctx) {
    const { contentParts, pushAttachment, scan } = ctx;
    const { formatImagesHeader } = require('../../../core/documents/attachmentExtractor');
    contentParts.push({ type: 'text', text: formatImagesHeader(att, result) });
    for (const img of result.images) {
        contentParts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: 'auto' } });
    }
    const pages = result.meta?.renderedPages || result.meta?.numPages;
    const { transcribeScanPages } = require('../../../core/documents/scanTranscript.mts');
    const transcript = await transcribeScanPages({
        provider: visionProviderOf(ctx), pages: result.images, name: att.name,
        usage: { source: 'chat_file_read', userId: ctx.userId, orgId: ctx.orgId || null, conversationId: ctx.convId || null },
    });
    if (transcript) {
        const safe = await scan(transcript, undefined, att.name);
        const text = `[${att.name}: text read from the scanned pages]\n---\n${safe}\n---`;
        contentParts.push({ type: 'text', text });
        await pushAttachment({ name: att.name, type: att.type, url, read: readState('scan', pages) }, text);
        return;
    }
    // No transcript: the pictures were seen in this turn only. Said as such,
    // so a later turn does not believe pages follow.
    await pushAttachment({ name: att.name, type: att.type, url, read: readState('pictures', pages) },
        `[${att.name}: a scan without readable text. Its pages were shown as pictures in the turn it was attached; no text of it was kept, so it cannot be read again here.]`);
}

/**
 * A file whose processing failed: the turn and its sidecar say so plainly.
 * @param {ChatAttachment} att
 * @param {AttachmentCtx} ctx
 * @param {string | null} [url]
 */
async function pushUnreadable(att, ctx, url = null) {
    const note = unreadableNote(att.name);
    ctx.contentParts.push({ type: 'text', text: note });
    await ctx.pushAttachment({ name: att.name, type: att.type, url, read: readState('unreadable') }, note);
}

/**
 * MP4s stay available in the member's file list. Only a temporary reference
 * enters this turn, and the original OpenAI upload expires even after a crash.
 * @param {ChatAttachment} att
 * @param {AttachmentCtx} ctx
 */
async function handleVideo(att, ctx) {
    const buffer = Buffer.from(base64Of(att.content), 'base64');
    const stored = await uploadOriginal({
        userId: ctx.userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`,
        buffer: () => buffer, contentType: 'video/mp4', label: 'video',
    });
    const { uploadAstraVideo } = require('./astraVideo.mts');
    const part = await uploadAstraVideo(buffer, ctx, message => log.warn(message)).catch(() => {
        log.warn('[DirectChat] OpenAI video upload failed');
        return null;
    });
    if (!part) return pushUnreadable(att, ctx, stored?.url || null);
    ctx.contentParts.push(part);
    await ctx.pushAttachment({ name: att.name, type: att.type, url: stored?.url || null, read: readState('read') });
}

/**
 * A file no reader here understands: kept (uploaded) so the person can open
 * it again, and said plainly to the model, which otherwise answered from
 * "This file has been uploaded" as if it had read it.
 * @param {ChatAttachment} att
 * @param {AttachmentCtx} ctx
 */
async function handleGenericFile(att, ctx) {
    const buffer = Buffer.from(base64Of(att.content), 'base64');
    const filename = safeName(att.name);
    const stored = await uploadOriginal({
        userId: ctx.userId, filename: () => `${uniquePrefix()}_${filename}`,
        buffer: () => buffer, contentType: att.type || 'application/octet-stream', label: 'file',
    });
    await pushUnreadable(att, ctx, stored ? stored.url : null);
}

/**
 * Any other upload, through the same extractor the agent path uses: plain
 * text, Markdown, JSON or code sent by the composer as a data: URL, and CAD
 * files. What the extractor cannot read goes to handleGenericFile.
 * @param {ChatAttachment} att
 * @param {AttachmentCtx} ctx
 */
async function handleExtractable(att, ctx) {
    const { contentParts, pushAttachment, scan, adapter, modelId } = ctx;
    const { extractAttachment, formatImagesHeader } = require('../../../core/documents/attachmentExtractor');
    /** @type {import('../../../core/documents/attachmentExtractor').ExtractResult} */
    let result;
    try {
        result = /** @type {import('../../../core/documents/attachmentExtractor').ExtractResult} */ (/** @type {unknown} */ (
            await extractAttachment(/** @type {import('../../../core/documents/attachmentExtractor').Attachment} */ (att), { modelSupportsVision: adapter.supportsVision(modelId) })));
    } catch (e) {
        log.warn(`[DirectChat] Extraction failed for ${log.nameForLog(att.name)}: ${/** @type {Error} */ (e).message}`);
        return handleGenericFile(att, ctx);
    }
    const hasText = result.kind === 'text' && typeof result.text === 'string' && result.text.trim();
    const hasPictures = result.kind === 'images' && Array.isArray(result.images) && result.images.length > 0;
    if (!hasText && !hasPictures) return handleGenericFile(att, ctx);
    const stored = await uploadOriginal({
        userId: ctx.userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`,
        buffer: () => Buffer.from(base64Of(att.content), 'base64'), contentType: att.type || 'application/octet-stream', label: 'file',
    });
    const url = stored ? stored.url : null;
    if (hasText) {
        const safe = await scan(/** @type {string} */ (result.text), result.pages, att.name);
        const docText = `[${att.name}]\n---\n${safe}\n---`;
        contentParts.push({ type: 'text', text: docText });
        await pushAttachment({ name: att.name, type: att.type, url, read: readState('read') }, docText);
        return;
    }
    // A drawing rendered as views: the header text rides along with the pictures.
    const header = `${formatImagesHeader(att, result)}${result.text ? `\n${result.text}` : ''}`;
    contentParts.push({ type: 'text', text: header });
    for (const img of result.images || []) {
        contentParts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: 'auto' } });
    }
    await pushAttachment({ name: att.name, type: att.type, url, read: readState('pictures') }, header);
}

/**
 * What a kept original is (an Office file or PDF), for office_inspect / office_edit.
 * @param {StoredSidecar} att
 */
function keptOriginalFacts(att) {
    /** @type {Record<string, string>} */
    const out = {};
    if (typeof att.format === 'string') out.format = att.format;
    if (typeof att.packageHash === 'string') out.packageHash = att.packageHash;
    return out;
}

/**
 * The fields of a sent-back sidecar this person may carry: storage keys under
 * their own prefix, a link to our own file route, the stored text and state,
 * and the document the upload was imported as (a document id only: the
 * document tools still read it as this person, core/documents/aiDocumentScope.js rule (e)).
 * @param {ChatAttachment & StoredSidecar} att
 * @param {string} userId
 */
function ownStoredSidecar(att, userId) {
    const own = /** @param {unknown} k */ (k) => typeof k === 'string' && !!userId && k.startsWith(`users/${userId}/`);
    /** @type {Record<string, unknown> & { name: string }} */
    const sidecar = { name: att.name, type: att.type, ...require('../../../core/documents/aiDocumentScope').importedDocumentFields(att) };
    if (own(att.storageKey)) Object.assign(sidecar, { storageKey: att.storageKey, ...keptOriginalFacts(att) });
    if (typeof att.url === 'string' && att.url.startsWith('/api/storage/file/')) sidecar.url = att.url;
    if (own(att.extractionKey)) sidecar.extractionKey = att.extractionKey;
    if (typeof att.extractedText === 'string' && att.extractedText) sidecar.extractedText = att.extractedText;
    const read = att.read && typeof att.read === 'object' ? /** @type {Partial<ReadState>} */ (att.read) : null;
    if (read && typeof read.state === 'string' && READ_STATES.has(read.state)) sidecar.read = readState(read.state, read.pages);
    return sidecar;
}

/**
 * The text of a sent-back sidecar: the stored full text, else the kept text.
 * @param {Record<string, unknown>} sidecar
 */
async function storedTextOf(sidecar) {
    if (typeof sidecar.extractionKey === 'string') {
        const { loadExtractedTextCached } = require('../../../core/documents/extractedTextStore');
        const full = await loadExtractedTextCached(sidecar.extractionKey);
        if (full) return full;
    }
    return typeof sidecar.extractedText === 'string' ? sidecar.extractedText : null;
}

/**
 * A file sent back from the conversation itself (retry or edit after a
 * reload): no content, but the sidecar stored with the message. Kept, so the
 * new user row still holds the file, and its text goes into the turn again;
 * that text names the document the upload was imported as, so it joins the
 * turn's document scope as in the turn of the upload.
 * @param {ChatAttachment & StoredSidecar} att
 * @param {AttachmentCtx} ctx
 */
async function handleStoredSidecar(att, ctx) {
    const { userId, contentParts, persistedAttachments, scan, adapter, modelId } = ctx;
    const sidecar = ownStoredSidecar(att, userId);
    require('../../../core/documents/aiDocumentScope').shareAttachedDocuments(ctx.documentScope, [sidecar]);
    if (typeof att.type === 'string' && att.type.startsWith('image/')) {
        if (typeof sidecar.storageKey === 'string' && adapter.supportsVision(modelId)) {
            const { generateTempDownloadUrl } = require('../../../utils/tempDownloadUrl');
            contentParts.push({ type: 'image_url', image_url: { url: generateTempDownloadUrl(sidecar.storageKey, 900), detail: 'auto' } });
        }
    } else {
        const text = await storedTextOf(sidecar);
        if (text) contentParts.push({ type: 'text', text: await scan(text, undefined, att.name) });
    }
    persistedAttachments.push(sidecar);
}

const READ_STATES = new Set(['read', 'scan', 'pictures', 'unreadable']);

/**
 * A stored sidecar sent back without its content.
 * @param {ChatAttachment & StoredSidecar} att
 */
const isStoredSidecar = (att) => !att.content && !!(att.extractedText || att.extractionKey || att.url || att.storageKey);

module.exports = { readState, pushScanPages, pushUnreadable, handleVideo, handleGenericFile, handleExtractable, handleStoredSidecar, isStoredSidecar };
