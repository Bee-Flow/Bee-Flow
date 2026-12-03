// @typecheck
/**
 * Office file delivery — where a file the chat built ends up.
 *
 * Two first-party tools build an Office file in-process:
 * create_word_document (.docx, integrations/wordDocumentTools.js) and
 * create_spreadsheet (.xlsx, integrations/spreadsheetTools.js). Both builders
 * are pure; this module is the one place that hands the bytes over, so the
 * two offer the same destinations with the same fallbacks:
 *
 *  - DOWNLOAD (the default): under the caller's own storage prefix
 *    (`users/<id>/documents/`), served by the storage proxy, which enforces
 *    the session, the prefix and a traversal guard and sends the bytes as an
 *    attachment. No ledger row and no expiry: the link lives in the chat.
 *  - NEXTCLOUD (`nextcloudPath`): after the Nextcloud scope guard of the
 *    matching nextcloud_create_* tool, as a direct call would.
 *  - ONEDRIVE (`oneDrivePath`): the signed-in Microsoft user's own drive,
 *    through Microsoft Graph with the session's token. An existing file is
 *    never overwritten: Graph renames the new one.
 *
 * A destination that refuses (not connected, denied, unreachable) never loses
 * the file: it is kept in storage behind a download link, with the reason
 * alongside so the model tells the user. Without a named destination the file
 * is a download at once: the model never asks first.
 *
 * In a chat the file is also kept in the person's Documents (a Word file as a
 * page, a workbook as a spreadsheet: core/documents/officeFileLibrary.mts), so
 * its card has Open beside Download. An incognito chat keeps nothing: no copy,
 * no object in storage; the bytes go to the browser on the card
 * (core/conversation/incognitoFile.mts).
 * The card's Download serves the file as built until that copy changes
 * (routes/studioDocuments/chatFile.mts).
 */

const crypto = require('crypto');
const log = require('../telemetry/log');
const { destinationPath, uploadToOneDrive } = require('./officeDestination');

const FILE_TOOLS = {
    create_word_document: {
        ext: 'docx', kind: 'word', noun: 'Word document', ncTool: 'nextcloud_create_document',
        // What the model is told about the Documents copy.
        copyNote: (id) => `Its copy in Documents (documentId ${id}) is what this chat changes when the user asks for a change: use document_read and document_edit on that documentId, not a new file.`,
        build: (args, ctx) => require('./wordDocumentTools').buildWordDocument(args, ctx),
    },
    create_spreadsheet: {
        ext: 'xlsx', kind: 'spreadsheet', noun: 'Excel workbook', ncTool: 'nextcloud_create_spreadsheet',
        // The editor has no number formats or conditional formatting, so a structural or formatting change rebuilds the file.
        copyNote: (id) => `Its copy in Documents (documentId ${id}) is for reading and for small value changes the user asks for in the open sheet (document_read, document_write). To change this workbook (a new tab, a chart, a number format, formatting, a column), build the WHOLE workbook again with create_spreadsheet under the SAME title with every sheet and the change: that keeps the formatting, and the new card is the workbook from then on. This card's Download is this file until its copy is edited.`,
        build: (args) => require('./spreadsheetTools').buildSpreadsheetFile(args),
    },
};

/**
 * The Office file tools' definitions (deck, Word, Excel), for
 * core/integrations/integrationTools.js to inject. Without the OneDrive app
 * the `oneDrivePath` parameter is left out, so an org or user that switched
 * OneDrive off is not offered it.
 */
function officeFileToolDefinitions({ oneDrive = true } = {}) {
    const defs = [
        ...require('./presentationTools').PRESENTATION_TOOLS,
        ...require('./wordDocumentTools').WORD_DOCUMENT_TOOLS,
        ...require('./spreadsheetTools').SPREADSHEET_TOOLS,
    ];
    if (oneDrive) return defs;
    return defs.map((d) => {
        const { oneDrivePath: _omit, ...properties } = d.function.parameters.properties;
        return { ...d, function: { ...d.function, parameters: { ...d.function.parameters, properties } } };
    });
}

function isOfficeFileTool(toolName) {
    return Object.prototype.hasOwnProperty.call(FILE_TOOLS, toolName);
}

/**
 * Put a built file in the user's Nextcloud at `path` (parent folders are
 * created). The caller has already run the Nextcloud scope guard for `path`.
 * Returns the upload result plus a `/f/<id>` deep link when one can be built,
 * or { error }.
 */
async function uploadToNextcloud(built, ctx, path) {
    const ncClient = require('./nextcloudClient');
    const { uploadBinaryFile } = require('./nextcloudFiles/webdav');
    let auth;
    try {
        auth = await ncClient.resolveAuth(ctx.session, ctx.userId);
    } catch (e) {
        return { error: e.message || 'Nextcloud is not connected.' };
    }
    const { baseUrl, fetch: ncFetch, authError, uid } = auth;
    const root = ncClient.webdavRoot(baseUrl, uid);
    let up;
    try {
        up = await uploadBinaryFile(ncFetch, root, path, built.buffer, built.contentType, authError, { wantFileId: true, baseUrl, uid });
    } catch (e) {
        // An unreachable host throws instead of answering { error }.
        log.warn(`[OfficeFileDelivery] Nextcloud upload failed: ${e.message}`);
        return { error: 'Nextcloud upload failed' };
    }
    if (up.error) return up;

    // The deep link a person can open. In connector mode `baseUrl` is the
    // ExApp proxy, so only the org's public URL qualifies (as for a deck).
    const linkBase = auth.publicBaseUrl || (auth.mode !== 'connector' ? String(baseUrl || '').replace(/\/+$/, '') : null);
    const fileId = up.fileId || null;
    return { ...up, fileId, webUrl: linkBase && fileId ? `${linkBase}/f/${fileId}` : null };
}

/**
 * Where the tool call asked the file to go, after the Nextcloud scope guard.
 * Returns { nextcloudPath?, nextcloudError?, oneDrivePath? } for buildAndDeliver.
 */
async function resolveDestinations(toolName, args, ctx, fileName) {
    const spec = FILE_TOOLS[toolName];
    const out = {};
    const ncPath = destinationPath(args.nextcloudPath, spec.ext, fileName);
    if (ncPath) {
        const ncScopeGuard = require('../core/integrations/ncScopeGuard');
        const denied = await ncScopeGuard.checkToolCall({ toolName: spec.ncTool, toolArgs: { path: ncPath }, userId: ctx.userId, orgId: ctx.orgId || null });
        if (denied) out.nextcloudError = denied.error || 'Nextcloud access was denied';
        else out.nextcloudPath = ncPath;
    }
    const odPath = destinationPath(args.oneDrivePath, spec.ext, fileName);
    if (odPath) out.oneDrivePath = odPath;
    return out;
}

/**
 * Build the file and hand it over. `ctx.nextcloudPath` / `ctx.oneDrivePath`
 * are resolved destinations (resolveDestinations); `ctx.nextcloudError` is a
 * scope-guard refusal to report. Whatever no destination took is kept in
 * storage behind a download link.
 *
 * @param {string} toolName  create_word_document | create_spreadsheet
 * @param {Record<string, unknown>} args      tool arguments
 * @param {{ userId?: string, orgId?: string|null, session?: object, provider?: string, incognito?: boolean,
 *   send?: (event: string, data: Record<string, unknown>) => void,
 *   nextcloudPath?: string, nextcloudError?: string, oneDrivePath?: string }} [ctx]
 */
async function buildAndDeliver(toolName, args = {}, ctx = {}) {
    const spec = FILE_TOOLS[toolName];
    if (!spec) return { error: `Unknown file tool ${toolName}` };
    const userId = ctx.userId;
    if (!userId) return { error: `No user context for the ${spec.noun} tool.` };

    const built = await spec.build(args, ctx);
    if (built.error) return built;
    const extra = built.extra || {};
    const note = built.note || '';
    // What the file really contains, counted from it: the model repeats this instead of guessing.
    const contents = built.summary ? ` What the file contains: ${built.summary}.` : '';
    // In a chat (a session), the file is also kept in Documents, so its card has Open: a preview without a download.
    // An incognito chat stores nothing of itself: no copy, and the card has Download only.
    const kept = ctx.session && ctx.incognito !== true ? await require('../core/documents/officeFileLibrary.mts').keepOfficeFileInLibrary({
        kind: spec.kind, userId, session: ctx.session, buffer: built.buffer, filename: built.filename, contentType: built.contentType, title: built.title,
    }) : null;
    const library = kept ? { documentId: kept.documentId, documentUrl: kept.url } : {};
    // What the model changes when the person asks for a change later in the chat.
    const keptNote = kept ? ` ${spec.copyNote(kept.documentId)}` : '';
    const fileCard = (fields) => ({ kind: spec.kind, mimeType: built.contentType, size: built.buffer.length, source: toolName, ...library, ...fields });

    const failures = [];
    if (ctx.nextcloudError) failures.push(`Nextcloud (${ctx.nextcloudError})`);
    if (ctx.nextcloudPath && !ctx.nextcloudError) {
        const path = ctx.nextcloudPath;
        const up = await uploadToNextcloud(built, ctx, path);
        if (!up.error) {
            const name = path.split('/').pop();
            return {
                ...up, filename: name, ...extra, ...library,
                file: fileCard({ name, path, webUrl: up.webUrl }),
                message: up.webUrl
                    ? `Saved ${path}${note}.${contents} Tell the user: [Open in Nextcloud Office](${up.webUrl}).${keptNote}`
                    : `Saved ${path}${note} to Nextcloud.${contents}${keptNote}`,
            };
        }
        failures.push(`Nextcloud (${up.error})`);
    }
    if (ctx.oneDrivePath) {
        const up = await uploadToOneDrive(built, ctx, ctx.oneDrivePath);
        if (!up.error) {
            return {
                ...up, filename: up.name, onedrive: true, ...extra, ...library,
                file: fileCard({ name: up.name, path: up.path, webUrl: up.webUrl }),
                message: `Saved ${up.path} to OneDrive${note}.${contents}` + (up.webUrl ? ` Tell the user: [Open in OneDrive](${up.webUrl}).` : '') + keptNote,
            };
        }
        failures.push(`OneDrive (${up.error})`);
    }

    // Incognito: no object in storage either; the bytes go to the browser on the card (core/conversation/incognitoFile.mts).
    if (ctx.incognito === true) return deliverIncognito({ toolName, spec, built, ctx, failures, more: `${note ? ` It was built${note}.` : ''}${contents}` });

    const storageStore = require('../stores/storageStore');
    if (typeof storageStore.isAvailable === 'function' && !storageStore.isAvailable()) {
        return { error: failures.length
            ? `The ${spec.noun} could not be saved to ${failures.join(' or ')}, and file storage is not available on this server either.`
            : `File storage is not available on this server, so the ${spec.noun} cannot be kept. Ask an administrator to configure storage, or save it into OneDrive (oneDrivePath) or Nextcloud (nextcloudPath).` };
    }

    const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const key = storageStore.buildKey(userId, 'documents', `${stamp}_${built.filename}`);
    await storageStore.uploadFile(key, built.buffer, built.contentType);
    const downloadUrl = storageStore.buildProxyUrl(key);
    const ncFailure = failures.find((f) => f.startsWith('Nextcloud'));

    return {
        success: true,
        downloadUrl,
        filename: built.filename,
        size: built.buffer.length,
        ...extra,
        ...library,
        ...(ncFailure ? { nextcloud: { error: ncFailure.slice('Nextcloud ('.length, -1) } } : {}),
        // The card the chat shows under the reply, whatever the model writes.
        file: fileCard({ name: built.filename, url: downloadUrl }),
        message: `${spec.noun} "${built.title || built.filename}" built${note}.${contents}`
            + (failures.length ? ` It could NOT be saved to ${failures.join(' or ')} — tell the user.` : '')
            + ` A chat shows it as a card with Open and Download, so write no link there; elsewhere the download link is [${built.filename}](${downloadUrl}).${keptNote}`,
    };
}

/**
 * A file built in an incognito chat that no named destination took: sent to the browser with its bytes, stored
 * nowhere. The result carries no card or address, so nothing of it is recorded for the chat.
 * @param {{ toolName: string, spec: { noun: string, kind: string },
 *   built: { buffer: Buffer, contentType: string, filename: string, title?: string, extra?: Record<string, unknown> },
 *   ctx: { send?: (event: string, data: Record<string, unknown>) => void }, failures: string[], more: string }} p
 */
function deliverIncognito({ toolName, spec, built, ctx, failures, more }) {
    const { sendIncognitoFile, incognitoFileMessage } = require('../core/conversation/incognitoFile.mts');
    const sent = sendIncognitoFile(ctx.send, { kind: spec.kind, name: built.filename, source: toolName }, built.buffer, built.contentType);
    return {
        success: sent,
        filename: built.filename,
        size: built.buffer.length,
        ...(built.extra || {}),
        message: incognitoFileMessage(spec.noun, built.title || built.filename, sent) + more
            + (failures.length ? ` It could NOT be saved to ${failures.join(' or ')}: tell the user.` : ''),
    };
}

/**
 * The dispatcher's entry: resolve where the file goes, then build and deliver it.
 * @param {string} toolName
 * @param {Record<string, any>} [args]
 * @param {{ userId?: string, orgId?: string|null, session?: object, provider?: string, incognito?: boolean }} [ctx]
 */
async function executeOfficeFileTool(toolName, args = {}, ctx = {}) {
    const spec = FILE_TOOLS[toolName];
    if (!spec) return { error: `Unknown file tool ${toolName}` };
    const fileName = toolName === 'create_word_document'
        ? require('./wordDocumentTools').safeWordFileName(args.fileName || args.title)
        : require('./spreadsheetTools').safeSpreadsheetFileName(args.fileName || args.title);
    const dest = await resolveDestinations(toolName, args || {}, ctx, fileName);
    return buildAndDeliver(toolName, args || {}, { ...ctx, ...dest });
}

module.exports = {
    officeFileToolDefinitions,
    isOfficeFileTool,
    executeOfficeFileTool,
    buildAndDeliver,
    destinationPath,
    uploadToOneDrive,
};

/**
 * Who asks, and where the file should go (resolveDestinations fills the last three).
 * @typedef {{ userId?: string, orgId?: string|null, session?: Express.Session, provider?: string, incognito?: boolean,
 *   nextcloudPath?: string, nextcloudError?: string, oneDrivePath?: string }} OfficeCtx
 * @typedef {{ buffer?: Buffer, contentType?: string, summary?: string }} BuiltFile
 */
