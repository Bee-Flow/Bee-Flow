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
 * (usecases/ai/directChat/attachmentReading.js), which the member's file chip shows. A file that
 * fails to process still gets a sidecar with a note, so the conversation keeps
 * saying truthfully that it could not be read.
 */

const configStore = require('../../../stores/configStore');
const log = require('../../../telemetry/log');
const { importUploadedSpreadsheet, isSpreadsheetUpload, opensInFilePanel } = require('./spreadsheetImportIntake');
const { base64Of, safeName, uniquePrefix, uploadOriginal } = require('../../../usecases/ai/directChat/attachmentUpload');
const { readState, pushScanPages, pushUnreadable, handleExtractable, handleStoredSidecar, isStoredSidecar } = require('../../../usecases/ai/directChat/attachmentReading');

const IMAGE_FALLBACK_MAX_BASE64 = 300 * 1024;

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
 * What an Office upload keeps about its original for office_inspect / office_edit (core/documents/officeFacts.mts):
 * the storage key, the format and the hash, and the facts line its text ends with. Only an Office package
 * (.docx/.xlsx/.pptx and their macro kinds) keeps its key here: an old .xls or an OpenDocument file cannot be
 * changed in place.
 * @param {Buffer} buffer
 * @param {{ key: string } | null} stored
 */
async function officeOriginal(buffer, stored) {
    const { readOfficeUploadFacts } = require('../../../core/documents/officeFacts.mts');
    const { runOoxmlJob } = require('../../../core/documents/ooxml/worker.mts');
    const facts = await readOfficeUploadFacts(buffer, (request) => runOoxmlJob(request));
    /** @type {Record<string, unknown>} */
    const kept = stored && facts.format ? { storageKey: stored.key, format: facts.format, packageHash: facts.packageHash } : {};
    return { line: facts.line ? `\n${facts.line}` : '', kept };
}

/**
 * A picture goes to the model as it is: the Privacy Shield reads text, not pictures. With the shield on, the member
 * is told (core/agentRuntime/attachmentScanGate uncheckedImageRow), never silently.
 * @param {{ shield?: unknown, summaries: unknown[] }} ctx
 * @param {string} filename
 */
function noteUncheckedImage(ctx, filename) {
    const row = require('../../../core/agentRuntime/attachmentScanGate').uncheckedImageRow(ctx.shield, filename);
    if (row) ctx.summaries.push(row);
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
        noteUncheckedImage(ctx, att.name || 'image');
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
 * What a PDF upload keeps about its original, for office_inspect / office_edit (its properties).
 * @param {Buffer} buffer
 * @param {{ key: string } | null} stored
 */
function pdfOriginal(buffer, stored) {
    if (!stored) return {};
    return { storageKey: stored.key, format: 'pdf', packageHash: require('../../../core/documents/officeFileVersions.mts').sha256(buffer) };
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
        // A [Page N] line per page, so read_file can return a page range later (core/documents/pageMarks.mts).
        const { markPages } = require('../../../core/documents/pageMarks.mts');
        const result = markPages(await extractAttachment(att, { modelSupportsVision: adapter.supportsVision(modelId) }));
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
            await pushAttachment({ name: att.name, type: att.type, url: pdfProxyUrl, ...pdfOriginal(pdfBuffer, stored), read: readState('read', result.meta?.numPages) }, docText);
        } else if (result.kind === 'images') {
            await pushScanPages(att, result, pdfProxyUrl, ctx);
            noteUncheckedImage(ctx, att.name || 'document.pdf');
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
 * @param {ChatAttachment} att
 */
const isOfficeDoc = (att) => officeDocKind(att) !== null;

/** Word-like or deck-like, by MIME type or name ending (macro-enabled and OpenDocument kinds included). */
const OFFICE_DOC_KINDS = [
    { deck: false, odf: false, types: ['wordprocessingml', 'ms-word.document.macroenabled', 'ms-word.template.macroenabled'], ends: ['.docx', '.docm', '.dotx', '.dotm'] },
    { deck: true, odf: false, types: ['presentationml', 'ms-powerpoint.presentation.macroenabled', 'ms-powerpoint.slideshow.macroenabled'], ends: ['.pptx', '.pptm', '.ppsx', '.potx'] },
    { deck: false, odf: true, types: ['opendocument.text'], ends: ['.odt'] },
    { deck: true, odf: true, types: ['opendocument.presentation'], ends: ['.odp'] },
];

/**
 * @param {ChatAttachment} att
 */
function officeDocKind(att) {
    const type = (att.type || '').toLowerCase();
    const name = (att.name || '').toLowerCase();
    return OFFICE_DOC_KINDS.find((k) => k.types.some((t) => type.includes(t)) || k.ends.some((e) => name.endsWith(e))) || null;
}

/**
 * How a Word-like or deck-like upload is read: its label, the MIME type it is stored with, and the one
 * it is parsed as (a macro-enabled or OpenDocument file by its own type, a plain one as the format it says it is).
 * @param {ChatAttachment} att
 */
function officeParseInfo(att) {
    const kind = officeDocKind(att);
    const isDeck = !!kind?.deck;
    const officeMime = isDeck
        ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const ownType = !!kind && (kind.odf || (att.type || '').toLowerCase().includes('macroenabled'));
    return { isDeck, officeMime, parseMime: ownType ? att.type || officeMime : officeMime, officeLabel: isDeck ? 'Presentation' : 'Word Document' };
}

/**
 * @param {ChatAttachment} att
 */
async function handleOffice(att, ctx) {
    const { userId, contentParts, pushAttachment, scan } = ctx;
    // DOCX / PPTX: Azure Document Intelligence (when enabled), then mammoth /
    // pptxExtractor. One branch for both: the pipeline is identical, only the
    // parser and the label differ.
    const { isDeck, officeMime, parseMime, officeLabel } = officeParseInfo(att);
    try {
        const docxBuffer = Buffer.from(base64Of(att.content), 'base64');
        const docxText = await extractOfficeText(docxBuffer, parseMime, att.name, { extracted: 'DOCX', failed: 'DOCX' });
        const stored = await uploadOriginal({
            userId, filename: () => `${uniquePrefix()}_${safeName(att.name)}`, buffer: () => docxBuffer, contentType: att.type || officeMime, label: 'DOCX',
        });
        const docxProxyUrl = stored ? stored.url : null;
        const original = await officeOriginal(docxBuffer, stored);

        if (docxText && !docxText.startsWith('[Document:') && !docxText.startsWith('[Presentation:')) {
            const safeDocxText = await scan(`${docxText}${original.line}`, undefined, att.name);
            const docText = `[${officeLabel}: ${att.name}]\n---\n${safeDocxText}\n---`;
            contentParts.push({ type: 'text', text: docText });
            await pushAttachment({ name: att.name, type: att.type, url: docxProxyUrl, ...original.kept, read: readState('read') }, docText);
            log.info(`[DirectChat] Extracted ${docxText.length} chars from DOCX: ${log.nameForLog(att.name)}`);
        } else {
            // extraction returned empty/error: fall back to container
            const note = `[${officeLabel}: ${att.name} — no extractable text, may contain only images]${original.line}`;
            contentParts.push({ type: 'text', text: note });
            await pushAttachment({ name: att.name, type: att.type, url: docxProxyUrl, ...original.kept, read: readState('unreadable') }, note);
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
        const original = await officeOriginal(spreadsheetBuffer, stored);

        // Also imported as a spreadsheet document: beside the chat only when the file itself cannot be shown (spreadsheetImportIntake.js)
        const beside = !opensInFilePanel(original.kept);
        const { base: importedBase, note: importedNote } = await importUploadedSpreadsheet({ req, send, userId, buffer: spreadsheetBuffer, att, documentScope, beside });

        if (sheetText && !sheetText.startsWith('[Spreadsheet:')) {
            const safeSheetText = await scan(`${sheetText}${original.line}`, undefined, att.name);
            const docText = `[Spreadsheet: ${att.name}]\n---\n${safeSheetText}\n---${importedNote}`;
            contentParts.push({ type: 'text', text: docText });
            await pushAttachment({ name: att.name, type: att.type, url: sheetProxyUrl, ...importedBase, ...original.kept, read: readState('read') }, docText);
            log.info(`[DirectChat] Extracted ${sheetText.length} chars from spreadsheet: ${log.nameForLog(att.name)}`);
        } else {
            const note = (sheetText || `[Spreadsheet: ${att.name} — no data found]`) + original.line + importedNote;
            contentParts.push({ type: 'text', text: note });
            await pushAttachment({ name: att.name, type: att.type, url: sheetProxyUrl, ...importedBase, ...original.kept, read: readState('unreadable') }, note);
        }
    } catch (e) {
        if (e && /** @type {{ code?: string }} */ (e).code === 'ATTACHMENT_PII_BLOCKED') throw e;
        log.error(`[DirectChat] Spreadsheet processing failed for ${log.nameForLog(att.name)}:`, /** @type {Error} */ (e).message);
        await pushUnreadable(att, ctx);
    }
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
    const { uploadAstraVideo } = require('../../../usecases/ai/directChat/astraVideo.mts');
    const part = await uploadAstraVideo(buffer, ctx, message => log.warn(message)).catch(() => {
        log.warn('[DirectChat] OpenAI video upload failed');
        return null;
    });
    if (!part) return pushUnreadable(att, ctx, stored?.url || null);
    ctx.contentParts.push(part);
    await ctx.pushAttachment({ name: att.name, type: att.type, url: stored?.url || null, read: readState('read') });
}

/**
 * Route one attachment to its format handler (first match wins).
 * @param {ChatAttachment} att
 */
async function processAttachment(att, ctx) {
    if (isStoredSidecar(att)) return handleStoredSidecar(att, ctx);
    if (att.type === 'video/mp4' && att.content) return handleVideo(att, ctx);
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
 * @typedef {{ storageKey?: unknown, url?: unknown, extractionKey?: unknown, extractedText?: unknown, read?: unknown, format?: unknown, packageHash?: unknown, documentId?: unknown, analysisCopy?: unknown }} StoredSidecar
 */

/**
 * @typedef {{ req: import('express').Request,
 *   send: (event: string, data: unknown) => void,
 *   documentScope: { markCreated(id: unknown): void } | undefined,
 *   userId: string,
 *   orgId?: string | null,
 *   convId?: string | null,
 *   res?: import('express').Response,
 *   adapter: { createClient?: (key: string, options: { baseUrl: string }) => import('../../../usecases/ai/directChat/astraVideo.mts').VideoClient, supportsVision(modelId: string): boolean, supportsDocuments?: (modelId: string) => boolean },
 *   modelId: string,
 *   config: { providerType?: string, apiKey?: string, url?: string } | null | undefined,
 *   shield: { enabled?: boolean } | null | undefined,
 *   contentParts: Array<Record<string, unknown>>,
 *   persistedAttachments: Array<Record<string, unknown>>,
 *   pushAttachment: (base: Record<string, unknown> & { name: string }, fullText?: string) => Promise<void>,
 *   scan: (text: string, pages: unknown, name: string) => Promise<string>,
 *   summaries: unknown[] }} AttachmentCtx
 */
