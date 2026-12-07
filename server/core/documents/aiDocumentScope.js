// @typecheck strict
/**
 * Which Studio documents the chat model may touch in a turn.
 *
 * Privacy rule: the AI reads a person's documents ONLY when the person pointed
 * at them. A document is in scope when
 *   (a) it is the one open next to the chat (`sidePanelDocument`, opened with
 *       the composer's "+" menu or an "@" mention),
 *   (b) the chat itself created it: a result of one of CREATE_TOOLS
 *       (`create_document`, `create_presentation`, `template_fill_start`, and
 *       the Word document or workbook whose copy is kept in Documents)
 *       recorded in the conversation's tool history (`toolHistory[].document`,
 *       or the start of the result's JSON in `resultPreview`), or such a call
 *       made earlier in THIS turn (added live through `markCreated`). The tool
 *       history is the stored conversation of this person, so a document made
 *       in another conversation is not in it. A link in the ASSISTANT's text
 *       does not count: a prompt injection could make the model echo one, and
 *       a document the model never made would slip into scope,
 *   (c) its id, or a Bee Flow document link, appears in a USER message of this
 *       conversation (an explicit reference),
 *   (d) a file of this conversation was built from it: the PDF's stored card
 *       names the document it is a render of (`officeOf.built.documentId`,
 *       added through `shareSourceDocuments`). The person brought that file
 *       into the chat, and changing it means changing that document and
 *       rendering it again (core/documents/pdfChangePath.mts), so asking them
 *       to point at the document as well would be asking twice. Only stored
 *       cards count: one is written by document_download (the document was in
 *       scope then) or when the file is opened from Documents (the document
 *       was read as this person, usecases/files/libraryFileChat.mts). It is
 *       shared, not made by the chat: a page among them still gets
 *       suggestions,
 *   (e) Bee Flow imported a file the person attached to this conversation as
 *       it: a spreadsheet upload becomes a spreadsheet document
 *       (routes/ai/directChat/spreadsheetImportIntake.js), opened beside the
 *       chat (`documentId` on the upload's sidecar in a USER message) or kept
 *       as the analysis copy of a workbook the file panel shows
 *       (`analysisCopy.documentId`). The turn of the upload marks it live; the
 *       sidecar keeps it for the later turns, whose model was told its id in
 *       the file's text. Made for the chat, like (b), but not listed among the
 *       documents the chat made. The server writes these fields when it reads
 *       an upload; they come back from the stored conversation, or from the
 *       person's own browser like an id they type (c) (an upload sent back
 *       after a reload, `shareAttachedDocuments`). The model never writes a
 *       sidecar, so a prompt injection cannot add one; ids in the file's TEXT
 *       grant nothing.
 * Anything else is refused by the tools, with an answer that does not say
 * whether the document exists. When the chat holds files, that answer names
 * them and the tools that read them (`notSharedAnswer`): the model mistook one
 * for a document, and the person already gave it.
 *
 * Pure: no store, no I/O. The request body is untrusted, so every input is
 * shape-checked and a malformed value simply contributes nothing.
 */

const MAX_ID = 100;
const MAX_NAME = 200;
// Document ids are UUIDs (stores/documentStore.js).
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// The tools that make a document, and what the model is told it made.
/** @type {Record<string, string>} */
const CREATE_TOOL_KINDS = {
    create_document: 'document', create_presentation: 'presentation', template_fill_start: 'document',
    create_word_document: 'page', create_spreadsheet: 'spreadsheet',
};
const CREATE_TOOLS = new Set(Object.keys(CREATE_TOOL_KINDS));
const CREATED_RE = /"documentId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;
const UUID_ONLY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOT_SHARED_HEAD = 'This document has not been shared with this chat.';
const STILL_STANDS = 'A change made to it earlier in this chat that its tool result confirmed still stands: do not call it into question.';
// Where a person opens a document beside the chat; the words name no English page, the model copies them into its answer.
const OPEN_IT = 'open it beside this chat (with the + in the message box, or by typing @ and its name), or to paste its link';
const NOT_SHARED = `${NOT_SHARED_HEAD} Ask the user to ${OPEN_IT}. ${STILL_STANDS}`;
/** Names the refusal lists, at most. */
const MAX_FILES_NAMED = 12;

/**
 * The refusal for a document outside the scope. Without files in the chat it is NOT_SHARED. With files it names
 * them and the tools that read them: the files a person attached are reached by name, never by a document id, and
 * the person must not be asked for what they already gave. It depends on the chat's files only, never on the
 * document asked for, so it still does not say whether that one exists.
 * @param {ReadonlyArray<unknown> | null | undefined} fileNames  the names of the files of this chat, oldest first
 * @returns {string}
 */
function notSharedAnswer(fileNames) {
    const names = [...new Set((Array.isArray(fileNames) ? fileNames : []).map(oneLine).filter(Boolean))].slice(-MAX_FILES_NAMED);
    if (names.length === 0) return NOT_SHARED;
    return `${NOT_SHARED_HEAD} If you meant a file attached to this chat (${names.map((n) => `"${n}"`).join(', ')}), it needs no sharing: `
        + 'read it by its name with read_file, or with office_inspect for a Word, Excel, PowerPoint or PDF file (the cells of a workbook: view "cells"), '
        + 'and never ask the user to attach them again or to open them beside the chat. '
        + `Only for another document, ask the user to ${OPEN_IT}. ${STILL_STANDS}`;
}

/**
 * @param {string} id
 */
const norm = (id) => String(id).toLowerCase();

const SELECTION_KINDS = new Set(['cell', 'range', 'rows', 'columns']);

/**
 * @typedef {{ id: string, name?: string, kind?: 'notebook', tab?: string, selection?: string,
 *   selectionKind?: 'cell' | 'range' | 'rows' | 'columns',
 *   slideSelection?: import('./slideSelection.mts').SlideSelection }} SidePanelDocument
 */

/**
 * The request's `sidePanelDocument`, or null when it is not a usable
 * `{ id: string <= 100 chars, name?: string, kind?: 'notebook' }`. The name is
 * a display hint: single line, capped. `kind: 'notebook'` marks a notebook open
 * in the panel (its id is a notebook's, not a document's); any other kind is
 * dropped. A spreadsheet's panel also says which tab is on screen (`tab`, an
 * id) and which cells are selected (`selection`, a range of the sheet, with
 * `selectionKind`); a value that is not one is dropped. A presentation's panel
 * may say which text is selected in it (`slideSelection`, ./slideSelection.mts).
 * @param {unknown} raw
 * @returns {SidePanelDocument | null}
 */
function normaliseSidePanelDocument(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const sent = /** @type {{ id?: unknown, kind?: unknown, name?: unknown, tab?: unknown, selection?: unknown, selectionKind?: unknown, slideSelection?: unknown }} */ (raw);
    const id = sent.id;
    if (typeof id !== 'string') return null;
    const trimmed = id.trim();
    if (!trimmed || trimmed.length > MAX_ID) return null;
    /** @type {SidePanelDocument} */
    const out = { id: trimmed };
    if (sent.kind === 'notebook') out.kind = 'notebook';
    if (typeof sent.name === 'string') {
        const name = sent.name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_NAME);
        if (name) out.name = name;
    }
    const slideSelection = require('./slideSelection.mts').normaliseSlideSelection(sent.slideSelection);
    return { ...out, ...sheetPlace(sent), ...(slideSelection ? { slideSelection } : {}) };
}

/**
 * A spreadsheet panel's tab on screen and selection, each only when well formed.
 * @param {{ tab?: unknown, selection?: unknown, selectionKind?: unknown }} sent
 * @returns {Pick<SidePanelDocument, 'tab' | 'selection' | 'selectionKind'>}
 */
function sheetPlace(sent) {
    /** @type {Pick<SidePanelDocument, 'tab' | 'selection' | 'selectionKind'>} */
    const out = {};
    const tab = typeof sent.tab === 'string' ? sent.tab.trim() : '';
    if (tab && tab.length <= MAX_ID) out.tab = tab;
    const { parseRange } = require('./sheetAssist/sheetRefs');
    if (typeof sent.selection !== 'string' || sent.selection.length > 20 || !parseRange(sent.selection)) return out;
    out.selection = sent.selection.trim().toUpperCase();
    if (typeof sent.selectionKind === 'string' && SELECTION_KINDS.has(sent.selectionKind)) out.selectionKind = /** @type {SidePanelDocument['selectionKind']} */ (sent.selectionKind);
    return out;
}

/** @param {unknown} content */
function textOf(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content.map((p) => (typeof p === 'string' ? p : (p && typeof p.text === 'string' ? p.text : ''))).join('\n');
    }
    return '';
}

/**
 * @param {RegExp} re
 * @param {string} text
 */
function matches(re, text) {
    /** @type {string[]} */
    const out = [];
    for (const m of text.matchAll(re)) out.push(m[1] || m[0]);
    return out;
}

/** @typedef {{ id: string, name: string, kind: string, tool: string }} MadeDocument  `tool` is the creation tool that made it */

/** A single-line, capped name, or '' for anything else. @param {unknown} v */
const oneLine = (v) => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_NAME) : '');

/** @param {unknown} v @returns {Record<string, unknown>} */
const asRecord = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {});

/**
 * The document a creation tool made: its id, name and kind. Null when the tool
 * makes no document or this call made none (an error, or a file that was not
 * kept in Documents).
 * @param {string} toolName
 * @param {unknown} result  the tool's result
 * @param {unknown} [args]  the tool's arguments
 * @returns {MadeDocument | null}
 */
function createdDocumentOf(toolName, result, args) {
    if (typeof toolName !== 'string' || !CREATE_TOOLS.has(toolName)) return null;
    const r = asRecord(result);
    if (r.error || typeof r.documentId !== 'string' || !UUID_ONLY_RE.test(r.documentId)) return null;
    const a = asRecord(args);
    const docType = typeof r.docType === 'string' && /^[a-z]{1,20}$/.test(r.docType) ? r.docType : '';
    return {
        id: norm(r.documentId),
        name: oneLine(r.name) || oneLine(a.title) || oneLine(a.name) || 'Untitled',
        kind: docType || CREATE_TOOL_KINDS[toolName],
        tool: toolName,
    };
}

/**
 * The document one entry of the stored tool history made: its `document`
 * field (written by the chat's tool loop), or else the id at the start of its
 * result preview.
 * @param {unknown} entry
 * @returns {MadeDocument | null}
 */
function madeByHistoryEntry(entry) {
    const t = asRecord(entry);
    if (typeof t.name !== 'string' || !CREATE_TOOLS.has(t.name)) return null;
    const doc = asRecord(t.document);
    if (typeof doc.id === 'string') {
        return createdDocumentOf(t.name, { documentId: doc.id, name: doc.name, docType: doc.kind }, t.args);
    }
    const m = typeof t.resultPreview === 'string' ? CREATED_RE.exec(t.resultPreview) : null;
    return m ? createdDocumentOf(t.name, { documentId: m[1] }, t.args) : null;
}

/**
 * @param {{ sidePanelDocument?: unknown,
 *   history?: Array<{ role?: string, content?: unknown, toolHistory?: unknown[], attachments?: unknown }>,
 *   message?: string }} [input] `sidePanelDocument`: the untrusted request field; `history`: the
 *   conversation's messages so far; `message`: the user's message of this turn
 * @returns {{ has(id: unknown): boolean, add(id: unknown): void, markCreated(id: unknown, made?: MadeDocument | null): void,
 *   createdInChat(id: unknown): boolean, ids(): string[], made(): MadeDocument[] }}
 */
function createDocumentScope({ sidePanelDocument, history, message } = {}) {
    const allowed = new Set();
    // The subset the chat itself made: a document the AI may write to directly
    // (core/documents/suggestions/policy.js), unlike one merely opened.
    // Keyed by id, with the name and kind the model is told (madeDocumentsPrompt.mts).
    /** @type {Map<string, MadeDocument | null>} */
    const created = new Map();
    const add = (/** @type {string} */ id) => {
        if (typeof id === 'string' && id.trim() && id.length <= MAX_ID) allowed.add(norm(id.trim()));
    };
    const markCreated = (/** @type {string} */ id, /** @type {MadeDocument | null | undefined} */ made = null) => {
        if (!(typeof id === 'string' && id.trim() && id.length <= MAX_ID)) return;
        add(id);
        const key = norm(id.trim());
        // Re-inserted so the list keeps the order of the latest make or remake.
        const known = created.get(key) || null;
        created.delete(key);
        created.set(key, made && made.id === key ? made : known);
    };

    const panel = normaliseSidePanelDocument(sidePanelDocument);
    // A notebook in the panel is no document: the document tools never reach it.
    if (panel && panel.kind !== 'notebook') add(panel.id);

    /** @type {string[]} */
    const userTexts = [];
    if (typeof message === 'string') userTexts.push(message);
    for (const msg of Array.isArray(history) ? history : []) {
        if (!msg || typeof msg !== 'object') continue;
        if (msg.role === 'user') {
            userTexts.push(textOf(msg.content));
            for (const id of importedDocumentIds(msg.attachments)) markCreated(id);
        } else if (msg.role === 'assistant') {
            for (const t of Array.isArray(msg.toolHistory) ? msg.toolHistory : []) {
                const made = madeByHistoryEntry(t);
                if (made) markCreated(made.id, made);
            }
        }
    }
    for (const text of userTexts) {
        for (const id of matches(UUID_RE, text)) add(id);
    }

    return {
        has: (id) => typeof id === 'string' && allowed.has(norm(id.trim())),
        add,
        markCreated,
        createdInChat: (id) => typeof id === 'string' && created.has(norm(id.trim())),
        ids: () => [...allowed],
        made: () => /** @type {MadeDocument[]} */ ([...created.values()].filter(Boolean)),
    };
}

/**
 * After a tool ran in the chat: when it made a document, mark it as made in
 * this turn's scope and answer the field its tool history entry keeps, so the
 * next turns of this conversation find it (createDocumentScope reads it back).
 * @param {{ markCreated?(id: unknown, made?: MadeDocument | null): void } | null | undefined} scope
 * @param {string} toolName
 * @param {unknown} result
 * @param {unknown} args
 * @returns {{ document?: MadeDocument }}
 */
function recordMadeDocument(scope, toolName, result, args) {
    const made = createdDocumentOf(toolName, result, args);
    if (!made) return {};
    if (scope && typeof scope.markCreated === 'function') scope.markCreated(made.id, made);
    return { document: made };
}

/**
 * Rule (d): the documents the files of the conversation were built from join
 * the turn's scope. `files` are the conversation's own files as the server
 * collected them from its stored rows (core/documents/chatFiles.mts), never a
 * list from the request.
 * @param {{ add?(id: unknown): void } | null | undefined} scope
 * @param {ReadonlyArray<{ built?: { documentId?: unknown } | null } | null | undefined> | null | undefined} files
 */
function shareSourceDocuments(scope, files) {
    if (!scope || typeof scope.add !== 'function') return;
    for (const file of Array.isArray(files) ? files : []) {
        const id = file && file.built ? file.built.documentId : null;
        if (typeof id === 'string') scope.add(id);
    }
}

/**
 * Rule (e): what an upload's sidecar says about the document it was imported as, shape-checked: `documentId` (the
 * import opened beside the chat; the chip links it) and `analysisCopy.documentId` (the analysis copy of a workbook).
 * Only a document id; anything else is left out. Also what an upload sent back after a reload keeps
 * (usecases/ai/directChat/attachmentReading.js).
 * @param {unknown} att  one sidecar
 * @returns {{ documentId?: string, analysisCopy?: { documentId: string } }}
 */
function importedDocumentFields(att) {
    const a = asRecord(att);
    const isId = (/** @type {unknown} */ v) => typeof v === 'string' && UUID_ONLY_RE.test(v);
    const copy = asRecord(a.analysisCopy).documentId;
    return {
        ...(isId(a.documentId) ? { documentId: /** @type {string} */ (a.documentId) } : {}),
        ...(isId(copy) ? { analysisCopy: { documentId: /** @type {string} */ (copy) } } : {}),
    };
}

/**
 * The documents the uploads of one user message were imported as (rule (e)).
 * @param {unknown} attachments  the sidecars of the message
 * @returns {string[]}
 */
function importedDocumentIds(attachments) {
    /** @type {string[]} */
    const ids = [];
    for (const att of Array.isArray(attachments) ? attachments : []) {
        const fields = importedDocumentFields(att);
        if (fields.documentId) ids.push(norm(fields.documentId));
        if (fields.analysisCopy) ids.push(norm(fields.analysisCopy.documentId));
    }
    return ids;
}

/**
 * Rule (e) for the uploads of THIS turn that were not imported again: a file sent back after a reload keeps the
 * document it was imported as, and its text names that document to the model once more. Made for the chat, as in
 * the turn of the upload.
 * @param {{ markCreated?(id: unknown): void } | null | undefined} scope
 * @param {unknown} attachments  the sidecars
 */
function shareAttachedDocuments(scope, attachments) {
    if (!scope || typeof scope.markCreated !== 'function') return;
    for (const id of importedDocumentIds(attachments)) scope.markCreated(id);
}

module.exports = {
    createDocumentScope, createdDocumentOf, recordMadeDocument, normaliseSidePanelDocument, shareSourceDocuments,
    shareAttachedDocuments, importedDocumentFields, notSharedAnswer, NOT_SHARED,
};
