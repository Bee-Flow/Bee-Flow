// @typecheck
/**
 * Direct Chat: per-format attachment handlers for the streaming turn (image,
 * Google Drive, PDF, DOCX/PPTX, spreadsheet, Gmail, plain text, generic file).
 * Each handler appends the prompt parts for one attachment to `contentParts`
 * and records its persistent sidecar through `pushAttachment`. Split out of
 * attachmentIntake.js; behaviour unchanged.
 *
 * Shared context `ctx`: { userId, orgId, convId, adapter, modelId, config, shield,
 * contentParts, persistedAttachments, pushAttachment, scan, summaries, req, send, documentScope }.
 *
 * Every sidecar carries `read`: what the chat could take from the file
 * (READ_STATES), which the member's file chip shows. A file that fails to
 * process still gets a sidecar with a note, so the conversation keeps saying
 * truthfully that it could not be read.
 */

const crypto = require('crypto');
const configStore = require('../../../stores/configStore');
const log = require('../../../telemetry/log');
const { importUploadedSpreadsheet, isSpreadsheetUpload } = require('./spreadsheetImportIntake');

const IMAGE_FALLBACK_MAX_BASE64 = 300 * 1024;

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
 * @param {string | undefined} content
 */
const base64Of = (content) => content.split(',')[1] || content;
/**
 * @param {string} name
 */
const safeName = (name) => name.replace(/[^a-zA-Z0-9.\-_]/g, '_');
const uniquePrefix = () => `upload_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

/**
 * Upload an original to RustFS for persistence. Returns the proxy URL, or
 * null when storage is unavailable or the upload failed (logged, non-fatal).
 * `filename` and `buffer` are thunks, evaluated only when storage is there.
 */
async function uploadOriginal({ userId, filename, buffer, contentType, label }) {
    const storageStore = require('../../../stores/storageStore');
    try {
        if (storageStore.isAvailable()) {
            const key = storageStore.buildKey(userId, 'uploads', filename());
            await storageStore.uploadFile(key, buffer(), contentType);
            const url = storageStore.buildProxyUrl(key);
            log.info(`[DirectChat] Uploaded ${label} to RustFS: ${key}`);
            return { key, url };
        }
    } catch (e) {
        log.warn(`[DirectChat] Failed to upload ${label} to RustFS: ${/** @type {Error} */ (e).message}`);
    }
    return null;
}

/**
 * Text of an office document or spreadsheet: Azure Document Intelligence
 * first when enabled (Markdown with tables/headings), then the local parser.
 * @param {Buffer<ArrayBuffer>} buffer
 * @param {string} mime
 * @param {string} name
 * @param {{ extracted: string; failed: string; }} kindLabel
 */
async function extractOfficeText(buffer, mime, name, kindLabel) {
    let text = '';
    const useAzureDoc = !!(await configStore.getConfig('use_azure_doc_processing'));
    if (useAzureDoc) {
        try {
            const { extractWithAzure, isAzureDocIntelligenceConfigured } = require('../../../core/documents/azureDocIntelligence');
            if (await isAzureDocIntelligenceConfigured()) {
                text = await extractWithAzure(buffer, name);
                if (text) {
                    log.info(`[DirectChat] ${kindLabel.extracted} extracted via Azure Document Intelligence: ${log.nameForLog(name)} (${text.length} chars)`);
                }
            }
        } catch (azureErr) {
            log.warn(`[DirectChat] Azure Document Intelligence failed for ${kindLabel.failed} ${log.nameForLog(name)}:`, /** @type {Error} */ (azureErr).message);
        }
    }
    if (!text) {
        const { parseDocument } = require('../../../core/documents/documentParser');
        text = await parseDocument(buffer, mime, name);
    }
    return text;
}

/**
 * @param {ChatAttachment} att
 */
async function handleImage(att, ctx) {
    const { userId, adapter, modelId, contentParts, persistedAttachments } = ctx;
    // Upload image to RustFS for persistence + inference URL
    /** @type {string | null} */
    let imageProxyUrl = null;
    /** @type {string | null} */
    let inferenceUrl = null;
    const ext = att.type.includes('jpeg') || att.type.includes('jpg') ? 'jpg' : 'png';
    const stored = await uploadOriginal({
        userId, filename: () => `${uniquePrefix()}.${ext}`,
        buffer: () => Buffer.from(base64Of(att.content), 'base64'), contentType: att.type, label: 'image',
    });
    if (stored) {
        imageProxyUrl = stored.url;
        persistedAttachments.push({ name: att.name, type: att.type, storageKey: stored.key, url: imageProxyUrl });
        try {
            // Temp URL for AI inference: keeps the persisted turn small (~200
            // chars vs 500-1000 KB base64). The provider adapter turns it back
            // into bytes at send-time; see core/imageInline.js for why no
            // provider may fetch it.
            const { generateTempDownloadUrl } = require('../../../utils/tempDownloadUrl');
            inferenceUrl = generateTempDownloadUrl(stored.key, 900);
            log.info(`[DirectChat] Image uploaded to RustFS → using URL for inference (${log.nameForLog(att.name)})`);
        } catch (e) {
            log.warn(`[DirectChat] Failed to upload image to RustFS: ${/** @type {Error} */ (e).message}`);
        }
    }
    if (!imageProxyUrl) {
        // Storage down/unconfigured: without a sidecar the image vanishes from
        // history entirely on the next turn. Persist capped base64 instead: the
        // historyHydrator lazily uploads `content` to RustFS once storage is back.
        if (typeof att.content === 'string' && att.content.length <= IMAGE_FALLBACK_MAX_BASE64) {
            persistedAttachments.push({ name: att.name, type: att.type, content: att.content });
        } else {
            log.warn(`[DirectChat] Storage unavailable and image too large to inline-persist (${log.nameForLog(att.name)})`);
        }
    }
    // Send as image data only if the current model supports vision
    if (adapter.supportsVision(modelId)) {
        const imageDataUrl = inferenceUrl || att.content;
        contentParts.push({ type: 'image_url', image_url: { url: imageDataUrl, detail: 'auto' } });
        if (!inferenceUrl) {
            log.info(`[DirectChat] RustFS unavailable — using base64 for ${log.nameForLog(att.name)}`);
        }
    } else {
        // Non-vision model: add a descriptive text note instead of a broken image reference
        contentParts.push({ type: 'text', text: `[Attached image: ${att.name || 'image'} — this model does not support vision. To analyze this image, switch to a vision-capable model such as GPT-4o, Claude 3, Gemini, or Pixtral.]` });
        log.info(`[DirectChat] Model ${modelId} doesn't support vision — converted image to text note`);
    }
}

/**
 * Text already extracted on the client (Drive export, Gmail body, text/*).
 * @param {ChatAttachment} att
 */
async function handleInlineText(att, ctx, { header, footer, type }) {
    const safe = await ctx.scan(att.content, undefined, att.name);
    const text = `${header}\n${safe}\n${footer}`;
    ctx.contentParts.push({ type: 'text', text });
    await ctx.pushAttachment({ name: att.name, type, read: readState('read') }, text);
}

/**
 * @param {ChatAttachment} att
 */
async function handlePdf(att, ctx) {
    const { userId, adapter, modelId, config, shield, contentParts, pushAttachment, scan, summaries } = ctx;
    // PDF, unified pipeline (server/core/attachmentExtractor.js):
    //   pdfjs → Azure Document Intelligence → Mistral OCR → vision fallback.
    // The helper handles the density heuristic and vision-capable fallback.
    try {
        const base64Data = base64Of(att.content);
        const pdfBuffer = Buffer.from(base64Data, 'base64');
        const stored = await uploadOriginal({
            userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`, buffer: () => pdfBuffer, contentType: att.type, label: 'PDF',
        });
        const pdfProxyUrl = stored ? stored.url : null;

        const { extractAttachment, formatTextHeader, formatFailureNote } = require('../../../core/documents/attachmentExtractor');
        const { nativePdfPart, isShieldActive } = require('../../../core/documents/nativePdf');
        const result = await extractAttachment(att, { modelSupportsVision: adapter.supportsVision(modelId) });
        log.info(`[DirectChat] PDF ${log.nameForLog(att.name)} extraction → kind=${result.kind}, source=${result.source || 'n/a'}`);

        if (result.kind === 'text') {
            // Privacy Shield: tokenise / block before the text is inlined into
            // the prompt. Throws AttachmentPrivacyBlock on block-action; the
            // intake surfaces that as a dlp_blocked SSE event.
            const scanResultsBefore = summaries.length;
            const safeText = await scan(result.text, result.pages, att.name);
            const wasTokenised = summaries.length > scanResultsBefore;
            const docText = `${formatTextHeader(att, result)}\n---\n${safeText}\n---`;
            // Always inline the extracted text. Some invoice PDFs embed fonts
            // with no usable ToUnicode CMap, and a native PDF parser hits the
            // same dead end pdfjs does; the OCR'd / pdfjs text alongside the
            // document block gives the model a guaranteed-readable channel.
            contentParts.push({ type: 'text', text: docText });
            // Also the original PDF (Claude, OpenAI, Azure) so the model sees
            // logos, signatures and layout. Never while the Privacy Shield is
            // active: the raw bytes carry what the text scan never saw. Rule
            // and size cap: core/documents/nativePdf.js. Current turn only,
            // the persisted sidecar holds the text + URL.
            const pdfPart = nativePdfPart({
                adapter, modelId, providerType: config?.providerType,
                shieldActive: isShieldActive(shield), tokenised: wasTokenised,
                base64Data, mediaType: att.type, filename: att.name, pages: result.meta?.numPages, tag: 'DirectChat',
            });
            if (pdfPart) contentParts.push(pdfPart);
            await pushAttachment({ name: att.name, type: att.type, url: pdfProxyUrl, read: readState('read', result.meta?.numPages) }, docText);
        } else if (result.kind === 'images') {
            await pushScanPages(att, result, pdfProxyUrl, ctx);
        } else {
            const failureNote = formatFailureNote(att, result);
            contentParts.push({ type: 'text', text: failureNote });
            await pushAttachment({ name: att.name, type: att.type, url: pdfProxyUrl, read: readState('unreadable') }, failureNote);
        }
    } catch (e) {
        if (e && /** @type {{ code?: string }} */ (e).code === 'ATTACHMENT_PII_BLOCKED') throw e;
        log.error(`[DirectChat] PDF processing failed for ${log.nameForLog(att.name)}:`, /** @type {Error} */ (e).message);
        await pushUnreadable(att, ctx);
    }
}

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
 * @param {ChatAttachment} att
 */
const isOfficeDoc = (att) => att.type?.includes('wordprocessingml') || att.name?.toLowerCase().endsWith('.docx') ||
    att.type?.includes('presentationml') || att.name?.toLowerCase().endsWith('.pptx');

/**
 * @param {ChatAttachment} att
 */
async function handleOffice(att, ctx) {
    const { userId, contentParts, pushAttachment, scan } = ctx;
    // DOCX / PPTX: Azure Document Intelligence (when enabled), then mammoth /
    // pptxExtractor. One branch for both: the pipeline is identical, only the
    // parser and the label differ.
    const isDeck = att.type?.includes('presentationml') || att.name?.toLowerCase().endsWith('.pptx');
    const officeMime = isDeck
        ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const officeLabel = isDeck ? 'Presentation' : 'Word Document';
    try {
        const docxBuffer = Buffer.from(base64Of(att.content), 'base64');
        const docxText = await extractOfficeText(docxBuffer, officeMime, att.name, { extracted: 'DOCX', failed: 'DOCX' });
        const stored = await uploadOriginal({
            userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`, buffer: () => docxBuffer, contentType: att.type || officeMime, label: 'DOCX',
        });
        const docxProxyUrl = stored ? stored.url : null;

        if (docxText && !docxText.startsWith('[Document:') && !docxText.startsWith('[Presentation:')) {
            const safeDocxText = await scan(docxText, undefined, att.name);
            const docText = `[${officeLabel}: ${att.name}]\n---\n${safeDocxText}\n---`;
            contentParts.push({ type: 'text', text: docText });
            await pushAttachment({ name: att.name, type: att.type, url: docxProxyUrl, read: readState('read') }, docText);
            log.info(`[DirectChat] Extracted ${docxText.length} chars from DOCX: ${log.nameForLog(att.name)}`);
        } else {
            // extraction returned empty/error: fall back to container
            const note = `[${officeLabel}: ${att.name} — no extractable text, may contain only images]`;
            contentParts.push({ type: 'text', text: note });
            await pushAttachment({ name: att.name, type: att.type, url: docxProxyUrl, read: readState('unreadable') }, note);
        }
    } catch (e) {
        if (e && /** @type {{ code?: string }} */ (e).code === 'ATTACHMENT_PII_BLOCKED') throw e;
        log.error(`[DirectChat] ${isDeck ? 'PPTX' : 'DOCX'} processing failed for ${log.nameForLog(att.name)}:`, /** @type {Error} */ (e).message);
        await pushUnreadable(att, ctx);
    }
}

/**
 * @param {ChatAttachment} att
 */
async function handleSpreadsheet(att, ctx) {
    const { req, send, userId, contentParts, pushAttachment, scan, documentScope } = ctx;
    // Spreadsheet: Azure Document Intelligence (when enabled), then the XLSX library
    try {
        const spreadsheetBuffer = Buffer.from(base64Of(att.content), 'base64');
        const mime = att.type || 'application/octet-stream';
        const sheetText = await extractOfficeText(spreadsheetBuffer, mime, att.name, { extracted: 'Spreadsheet', failed: 'spreadsheet' });
        const stored = await uploadOriginal({
            userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`, buffer: () => spreadsheetBuffer, contentType: mime, label: 'spreadsheet',
        });
        const sheetProxyUrl = stored ? stored.url : null;

        // Also open it as a spreadsheet document next to the chat (when the person has them)
        const { base: importedBase, note: importedNote } = await importUploadedSpreadsheet({ req, send, userId, buffer: spreadsheetBuffer, att, documentScope });

        if (sheetText && !sheetText.startsWith('[Spreadsheet:')) {
            const safeSheetText = await scan(sheetText, undefined, att.name);
            const docText = `[Spreadsheet: ${att.name}]\n---\n${safeSheetText}\n---${importedNote}`;
            contentParts.push({ type: 'text', text: docText });
            await pushAttachment({ name: att.name, type: att.type, url: sheetProxyUrl, ...importedBase, read: readState('read') }, docText);
            log.info(`[DirectChat] Extracted ${sheetText.length} chars from spreadsheet: ${log.nameForLog(att.name)}`);
        } else {
            const note = (sheetText || `[Spreadsheet: ${att.name} — no data found]`) + importedNote;
            contentParts.push({ type: 'text', text: note });
            await pushAttachment({ name: att.name, type: att.type, url: sheetProxyUrl, ...importedBase, read: readState('unreadable') }, note);
        }
    } catch (e) {
        if (e && /** @type {{ code?: string }} */ (e).code === 'ATTACHMENT_PII_BLOCKED') throw e;
        log.error(`[DirectChat] Spreadsheet processing failed for ${log.nameForLog(att.name)}:`, /** @type {Error} */ (e).message);
        await pushUnreadable(att, ctx);
    }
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
    let result;
    try {
        result = await extractAttachment(att, { modelSupportsVision: adapter.supportsVision(modelId) });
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
    for (const img of result.images) {
        contentParts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: 'auto' } });
    }
    await pushAttachment({ name: att.name, type: att.type, url, read: readState('pictures') }, header);
}

/**
 * The fields of a sent-back sidecar this person may carry: storage keys under
 * their own prefix, a link to our own file route, the stored text and state.
 * @param {ChatAttachment & StoredSidecar} att
 * @param {string} userId
 */
function ownStoredSidecar(att, userId) {
    const own = /** @param {unknown} k */ (k) => typeof k === 'string' && !!userId && k.startsWith(`users/${userId}/`);
    /** @type {Record<string, unknown> & { name: string }} */
    const sidecar = { name: att.name, type: att.type };
    if (own(att.storageKey)) sidecar.storageKey = att.storageKey;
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
 * new user row still holds the file, and its text goes into the turn again.
 * @param {ChatAttachment & StoredSidecar} att
 * @param {AttachmentCtx} ctx
 */
async function handleStoredSidecar(att, ctx) {
    const { userId, contentParts, persistedAttachments, scan, adapter, modelId } = ctx;
    const sidecar = ownStoredSidecar(att, userId);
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

/**
 * Route one attachment to its format handler (first match wins).
 * @param {ChatAttachment} att
 */
async function processAttachment(att, ctx) {
    if (isStoredSidecar(att)) return handleStoredSidecar(att, ctx);
    if (att.type && att.type.startsWith('image/') && att.content) return handleImage(att, ctx);
    if (att.source === 'google-drive' && att.content) {
        // Google Drive file: already exported as plain text, inject directly
        return handleInlineText(att, ctx, { header: `--- Google Drive: ${att.name} ---`, footer: `--- End of ${att.name} ---`, type: 'google-drive' });
    }
    if (att.content && att.type && att.type.includes('pdf')) return handlePdf(att, ctx);
    if (att.content && isOfficeDoc(att)) return handleOffice(att, ctx);
    if (att.content && isSpreadsheetUpload(att)) return handleSpreadsheet(att, ctx);
    if (att.source === 'gmail' && att.content) {
        // Gmail email: GmailPicker sends the body as plain text (type
        // 'text/plain'). Inject it directly like Google Drive does; otherwise it
        // fell into the generic branch, which base64-decoded the plaintext into
        // garbage and the model never saw the email.
        return handleInlineText(att, ctx, { header: `--- Gmail: ${att.name} ---`, footer: `--- End of ${att.name} ---`, type: 'gmail' });
    }
    if (att.content && att.type && att.type.startsWith('text/') && !String(att.content).startsWith('data:')) {
        // Text that is already text (an integration picker): inline as is.
        return handleInlineText(att, ctx, { header: `--- ${att.name} ---`, footer: `--- End of ${att.name} ---`, type: att.type });
    }
    // Everything else, a composer upload of a .txt / .md / .json included
    // (always a data: URL), goes through the extractor.
    if (att.content) return handleExtractable(att, ctx);
    return undefined;
}

module.exports = { processAttachment };

/**
 * @typedef {{ name: string,
 *   type?: string,
 *   content?: string,
 *   source?: string }} ChatAttachment
 * @typedef {{ storageKey?: unknown, url?: unknown, extractionKey?: unknown, extractedText?: unknown, read?: unknown }} StoredSidecar
 */

/**
 * @typedef {{ req: import('express').Request,
 *   send: (event: string, data: unknown) => void,
 *   documentScope: { markCreated(id: unknown): void } | undefined,
 *   userId: string,
 *   orgId?: string | null,
 *   convId?: string | null,
 *   adapter: { supportsVision(modelId: string): boolean, supportsDocuments?: (modelId: string) => boolean },
 *   modelId: string,
 *   config: { providerType?: string, apiKey?: string, url?: string } | null | undefined,
 *   shield: { enabled?: boolean } | null | undefined,
 *   contentParts: Array<Record<string, unknown>>,
 *   persistedAttachments: Array<Record<string, unknown>>,
 *   pushAttachment: (base: Record<string, unknown> & { name: string }, fullText?: string) => Promise<void>,
 *   scan: (text: string, pages: unknown, name: string) => Promise<string>,
 *   summaries: unknown[] }} AttachmentCtx
 */

/**
 * @typedef {{ userId: string,
 *   filename: () => string,
 *   buffer: () => Buffer<ArrayBuffer>,
 *   contentType: string,
 *   label: string }} UploadOriginalArgs
 */
