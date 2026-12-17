// @typecheck strict
'use strict';
/**
 * What a direct-chat turn (POST /ai/chat/direct/stream) may carry.
 *
 * TYPED, NOT CLOSED — deliberately. The chat engine builds this body from
 * its host's extras (`getNotebookPayload()`, `directMode.getExtraPayload()`)
 * and posts the SAME bag to a host's own endpoint when it has one
 * (`customEndpoint`: the notebook and webpage chats). A key one endpoint does
 * not read is therefore expected here, not a typo; refusing it would break a
 * host the moment it adds an extra for its own endpoint. What this schema
 * does is make every key the turn DOES read the type the turn assumes:
 *
 *   - `webSearchEnabled: "false"` searched the web (the text is truthy), and
 *     `memoryWriteEnabled: "false"` wrote the turn to memory (only the boolean
 *     false stopped it). Both now read "false" as false; anything else that is
 *     not a boolean is a 400.
 *   - a `history` or `attachments` that is not a list reached `.length` and
 *     `.map` inside the turn, after the SSE headers had gone out.
 *
 * Shared with routes/ai/notebookChat.js and routes/ai/webpageChat.js, which
 * take the same engine's bag.
 */

const { z, worded, orEmpty, flag, onUnknownKeys, typeError } = require('../../../core/http/schemaParts');

/**
 * @param {string} name
 * @param {number} max
 */
const text = (name, max) => worded(`${name} is text.`).max(max, `${name} is at most ${max} characters.`);
/**
 * @param {string} name
 */
const list = (name) => z.array(z.unknown(), { error: typeError({ invalid: `${name} is a list.` }) });
/**
 * @param {string} name
 */
const bag = (name) => z.record(z.string(), z.unknown(), { error: typeError({ invalid: `${name} is an object.` }) });
/**
 * @param {string} name
 */
const onOff = (name) => flag(`${name} is true or false.`);

/**
 * One attachment: an object. A server-side file `path` is never taken from a
 * client: the key is dropped, so no tool can read a file named by the caller.
 */
const attachment = z.record(z.string(), z.unknown(), { error: typeError({ invalid: 'Each attachment is an object.' }) })
    .transform(({ path: _ignored, ...rest }) => rest);
const attachmentList = z.array(attachment, { error: typeError({ invalid: 'attachments is a list.' }) });

/** The keys every chat-engine turn shares, typed. */
const TURN_SHAPE = {
    message: text('message', 1_000_000).nullish(),
    conversationId: text('conversationId', 200).nullish(),
    modelTier: text('modelTier', 100).nullish(),
    history: list('history').nullish(),
    attachments: attachmentList.nullish(),
    timezone: text('timezone', 100).nullish(),
    reasoningEffort: text('reasoningEffort', 40).nullish(),
    webSearchEnabled: onOff('webSearchEnabled').nullish(),
    // The composer's Browse websites switch: false takes browse_web out of this turn.
    browseWebEnabled: onOff('browseWebEnabled').nullish(),
    // The composer's Image switch: this one message asks for an image. The words stay the person's own.
    createImage: onOff('createImage').nullish(),
    memoryWriteEnabled: onOff('memoryWriteEnabled').nullish(),
    memoryReadEnabled: onOff('memoryReadEnabled').nullish(),
    disabledMedia: bag('disabledMedia').nullish(),
};

/**
 * What the person selected in the file panel beside the chat: the file by name, the version on
 * screen, and 1 to 20 items. An item is a ref ("s2/7" a shape, "s4/bg" a whole slide,
 * "Sheet1!B2:D9" cells, "p:<id>" a paragraph), one paragraph of a slide's text shape ({ ref, quote }: the line
 * clicked in a PowerPoint file), text selected on a page ({ page, quote }: Word, PDF)
 * or a dragged area of a PDF page ({ page, area: [x, y, w, h] }, fractions of the page). `pageCount`
 * is the number of pages the selection was made on. Closed. The server reads refs from the file
 * itself and maps quotes to paragraphs there (usecases/ai/directChat/fileSelection.mts).
 */
const FILE_SELECTION_TEXT = 'fileSelection is { name, version, items, pageCount? } with 1 to 20 items: refs such as "s2/7" or "Sheet1!B2:D9", { ref, quote }, { page, quote } or { page, area: [x, y, w, h] }.';
const PAGE_TEXT = 'page is a whole number from 1.';
const AREA_TEXT = 'area is [x, y, w, h], each a fraction of the page from 0 to 1.';
const QUOTE_TEXT = 'quote is the selected text, 1 to 2000 characters.';
const pageNumber = (/** @type {string} */ message) => z.number({ error: typeError({ invalid: message }) }).int(message).min(1, message).max(100_000, message);
const fraction = z.number({ error: typeError({ invalid: AREA_TEXT }) }).min(0, AREA_TEXT).max(1, AREA_TEXT);
const SelectionRef = worded('Each item is a ref such as "s2/7".').min(1, FILE_SELECTION_TEXT).max(64, FILE_SELECTION_TEXT);
const SelectionQuote = z.object({
    page: pageNumber(PAGE_TEXT),
    quote: worded(QUOTE_TEXT).trim().min(1, QUOTE_TEXT).max(2000, QUOTE_TEXT),
}, { error: onUnknownKeys(FILE_SELECTION_TEXT, typeError({ invalid: FILE_SELECTION_TEXT })) }).strict();
const SelectionShapeQuote = z.object({
    ref: worded('Each item is a ref such as "s2/7".').min(1, FILE_SELECTION_TEXT).max(64, FILE_SELECTION_TEXT),
    quote: worded(QUOTE_TEXT).trim().min(1, QUOTE_TEXT).max(2000, QUOTE_TEXT),
}, { error: onUnknownKeys(FILE_SELECTION_TEXT, typeError({ invalid: FILE_SELECTION_TEXT })) }).strict();
const SelectionArea = z.object({
    page: pageNumber(PAGE_TEXT),
    area: z.tuple([fraction, fraction, fraction, fraction], { error: typeError({ invalid: AREA_TEXT }) }),
}, { error: onUnknownKeys(FILE_SELECTION_TEXT, typeError({ invalid: FILE_SELECTION_TEXT })) }).strict();
const FileSelection = z.object({
    name: text('fileSelection.name', 500),
    version: z.number({ error: typeError({ invalid: 'fileSelection.version is a whole number from 1.' }) })
        .int('fileSelection.version is a whole number from 1.').min(1, 'fileSelection.version is a whole number from 1.'),
    items: z.array(z.union([SelectionRef, SelectionShapeQuote, SelectionQuote, SelectionArea], { error: typeError({ invalid: FILE_SELECTION_TEXT }) }), { error: typeError({ invalid: FILE_SELECTION_TEXT }) })
        .min(1, FILE_SELECTION_TEXT).max(20, FILE_SELECTION_TEXT),
    pageCount: pageNumber('fileSelection.pageCount is a whole number from 1.').nullish(),
}, { error: onUnknownKeys(FILE_SELECTION_TEXT, typeError({ invalid: FILE_SELECTION_TEXT })) }).strict();

const DeliveryBody = z.strictObject({
    token: z.string().length(64),
    action: z.enum(['stop', 'resume']),
    after: z.number().int().nonnegative(),
});

/** The direct chat's own additions. */
const DirectTurnBody = orEmpty(z.object({
    resumeStream: z.boolean().optional(),
    ...TURN_SHAPE,
    imageGenSettings: bag('imageGenSettings').nullish(),
    nanoBananaSettings: bag('nanoBananaSettings').nullish(),
    notebookspaceContent: text('notebookspaceContent', 5_000_000).nullish(),
    notebookspaceSelection: text('notebookspaceSelection', 1_000_000).nullish(),
    notebookspaceAvailable: onOff('notebookspaceAvailable').nullish(),
    projectId: text('projectId', 200).nullish(),
    // The Studio document open next to the chat. Shape is checked again in
    // core/documents/aiDocumentScope.js; a bad value is ignored, not refused.
    sidePanelDocument: z.unknown().optional(),
    fileSelection: FileSelection.nullish(),
    systemPrompt: text('systemPrompt', 200_000).nullish(),
    activeSkillIds: list('activeSkillIds').nullish(),
    activatedSessionSkillIds: list('activatedSessionSkillIds').nullish(),
    knowledgeBaseIds: list('knowledgeBaseIds').nullish(),
    // Chat signals (core/privacy/chatSignals.js): the notice marker the
    // composer sends when it showed the chat-signals line for exactly this
    // configuration (`direct@<version>`), and the person's "don't count my
    // chat turns" switch. A turn without the marker is not counted.
    chatSignalsNotice: text('chatSignalsNotice', 120).nullish(),
    chatSignalsOptOut: onOff('chatSignalsOptOut').nullish(),
    // Incognito: nothing of the conversation is stored, the client sends the
    // whole history every turn (core/conversation/incognito.mts).
    incognito: onOff('incognito').nullish(),
    // The client can draw the ask_user card (core/conversation/askForm.mts); without it the tool is not offered.
    askFormUi: onOff('askFormUi').nullish(),
    // The answers of an ask_user card this message carries, for the chat to draw; shaped by sanitizeFormAnswers.
    formAnswers: z.unknown().optional(),
    // The client can draw A2UI interfaces (core/conversation/a2uiTool.mts); without it show_ui is not offered.
    a2uiUi: onOff('a2uiUi').nullish(),
    // The action of an A2UI button this message carries, for the chat to draw; shaped by sanitizeA2uiAction.
    a2uiAction: z.unknown().optional(),
}, { error: typeError({ invalid: 'A chat turn is a JSON object.' }) }).passthrough());

/**
 * The editor selection a bubble-menu action (Rewrite, Shorten, Expand, Ask)
 * sends with its turn. It was declared as text while the page sent this object
 * and the handler read `.text`, so every one of those actions was refused
 * with a 400. Closed: it is one shape, written by one caller.
 */
const SELECTION_TEXT = 'notebookSelection is { text, from?, to?, action? }.';
/**
 * @param {string} name
 */
const position = (name) => z.number({ error: typeError({ invalid: `${name} is a position in the document.` }) })
    .int(`${name} is a position in the document.`).min(0, `${name} is a position in the document.`);
const NotebookSelection = z.object({
    text: text('notebookSelection.text', 1_000_000),
    from: position('notebookSelection.from').nullish(),
    to: position('notebookSelection.to').nullish(),
    action: z.enum(['rewrite', 'shorten', 'expand', 'ask'], { error: () => 'notebookSelection.action is rewrite, shorten, expand or ask.' }).nullish(),
}, { error: onUnknownKeys(SELECTION_TEXT, typeError({ invalid: SELECTION_TEXT })) }).strict();

/** A turn about a notebook (routes/ai/notebookChat.js). */
const NotebookTurnBody = orEmpty(z.object({
    ...TURN_SHAPE,
    notebookId: text('notebookId', 200).nullish(),
    documentContent: text('documentContent', 5_000_000).nullish(),
    notebookSelection: NotebookSelection.nullish(),
    // The document version the page has loaded: an AI edit is written only
    // over that version, never blindly over a newer save.
    docVersion: z.number({ error: typeError({ invalid: 'docVersion is the whole-number version you loaded.' }) })
        .int('docVersion is the whole-number version you loaded.')
        .min(0, 'docVersion is the whole-number version you loaded.').nullish(),
}, { error: typeError({ invalid: 'A chat turn is a JSON object.' }) }).passthrough());

/**
 * A turn about a webpage (routes/ai/webpageChat.js). `chatMode` fell back to
 * `auto` for anything it did not know, so a typo in `plan` — propose, change
 * nothing — made the builder edit the page straight away.
 */
const WebpageTurnBody = orEmpty(z.object({
    ...TURN_SHAPE,
    webpageId: text('webpageId', 200).nullish(),
    htmlContent: text('htmlContent', 10_000_000).nullish(),
    cssContent: text('cssContent', 10_000_000).nullish(),
    jsContent: text('jsContent', 10_000_000).nullish(),
    webpageSelection: z.unknown().optional(),
    planExecution: z.unknown().optional(),
    chatMode: z.enum(['ask', 'auto', 'plan'], { error: () => 'chatMode is ask, auto or plan.' }).nullish(),
}, { error: typeError({ invalid: 'A chat turn is a JSON object.' }) }).passthrough());

module.exports = { DeliveryBody, TURN_SHAPE, FileSelection, DirectTurnBody, NotebookTurnBody, NotebookSelection, WebpageTurnBody };
