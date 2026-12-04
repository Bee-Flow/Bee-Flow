// @typecheck
/**
 * A presentation as a Studio Document.
 *
 * A document in the library is two text slots and a settings bag
 * (stores/documentStore.js). For `docType: 'presentation'` the body slot holds
 * the deck OUTLINE — the markdown grammar of core/documents/deckModel.js, one
 * `## ` per slide, ```chart / ```stats blocks, `### ` cards — and the `css`
 * slot is unused, because slides are painted by the deck engine (a resolved
 * theme → pptxgenjs or the PDF/HTML slide renderer), never by a stylesheet
 * the author wrote. What a document keeps of its look is `settings.deck`: the
 * per-deck overrides of deckThemeOptions.js (preset, colours, typefaces,
 * cover and table style, logo, footer, a template deck), each one optional,
 * layered on the organisation's house style at render time — so changing the
 * house style restyles every presentation that did not choose otherwise, the
 * way it restyles every invoice. `settings.houseStyle === false` is the same
 * per-document opt-out documents have.
 *
 * WHY THE OUTLINE AND NOT THE NORMALISED DECK. The outline is what a person
 * edits and what a model writes; it round-trips through deckToMarkdown, it
 * takes `{{placeholders}}` like any other document, and it is small. The
 * normalised deck is derived from it on every render, exactly as a document's
 * HTML is composed on every render.
 *
 * PLACEHOLDERS FILL AS TEXT. documentTemplate escapes values for markup; an
 * outline is markdown the deck renderer escapes itself when it paints, so the
 * fill here runs with escaping OFF (documentContract passes that through for
 * this type). A value with a `## ` in it therefore becomes a heading — which
 * is the honest reading of "put this text on the slide".
 *
 * ONE RENDER PATH for three surfaces: the editor's viewer (`html`), the
 * download (`pptx`/`pdf`), an automation's fill_document and an app's
 * fill_document all go through renderDeckDocument → presentationRenderer, so
 * what the person previews is what the automation mails out.
 */

'use strict';

const { featureModule } = require('../featureModules');
const { normalizeDeck, DECK_LIMITS } = require('./deckModel');
const { normaliseDeckOverrides } = require('./deckThemeOptions');
const log = require('../../telemetry/log');

const DECK_DOC_TYPE = 'presentation';

/** Whether this library document is a presentation (its body is an outline). */
function isDeckDocument(doc) {
    return !!doc && typeof doc === 'object' && doc.docType === DECK_DOC_TYPE;
}

/** The look this document chose for itself — only the keys it actually set. */
function deckOverridesOf(doc) {
    return normaliseDeckOverrides(doc && doc.settings && doc.settings.deck);
}

/**
 * The outline → a normalised deck. `fill` is documentContract's report for
 * the placeholders (missing names, validation issues); with `values` absent
 * the outline is rendered as written, tokens and all — that is what the
 * editor shows, the way a document's preview shows its tokens.
 *
 * The cover title is the outline's `# ` line; a document whose outline has
 * none is titled after itself.
 */
function deckFromDocument(doc, values = null, { sectionOverrides = {} } = {}) {
    if (!isDeckDocument(doc)) {
        throw Object.assign(new Error('This document is not a presentation.'), { errorClass: 'document_not_deck', status: 422 });
    }
    let outline = String(doc.bodyHtml || '');
    let fill = null;
    if (values !== null && values !== undefined) {
        const { prepareDocument } = require('./documentContract');
        fill = prepareDocument(doc, values, sectionOverrides);
        outline = fill.bodyHtml;
    }
    if (!outline.trim()) {
        throw Object.assign(
            new Error(`The presentation "${doc.name || 'presentation'}" has no slides yet.`),
            { errorClass: 'document_empty', status: 400 },
        );
    }
    const deck = normalizeDeck({ markdown: outline });
    if (!deck.title) deck.title = String(doc.name || 'Presentation').trim().slice(0, DECK_LIMITS.maxTitleChars);
    return { deck, fill };
}

/**
 * @typedef {{ document: import('../../stores/documentStore').DocumentView, values?: any|null, format?: 'pptx'|'pdf'|'html',
 *   orgId?: string|null, marking?: any|null, resolveImage?: ((ref: unknown) => Promise<string|null>) | null,
 *   draft?: { bodyHtml?: unknown, settings?: Record<string, unknown> } | null,
 *   sectionOverrides?: Record<string, any>, assertFilled?: boolean, placeholders?: boolean,
 *   countWords?: { one?: string, other?: string } | null }} RenderDeckArgs
 */

/**
 * Render a presentation document.
 *
 * @param {RenderDeckArgs} [args]  `document` is a documentStore document (docType 'presentation');
 *   `values` the placeholder values (null = render the outline as written); `format` html = the
 *   on-screen slide viewer; `orgId` whose house style; `marking` the AI-content marking, or null;
 *   `resolveImage` how image references become bytes (presentationRenderer.makeUserImageResolver);
 *   `draft` unsaved settings to preview with (the editor's look tab), merged over the stored ones;
 *   `sectionOverrides` per-section overrides for this render; `assertFilled` refuses to render
 *   with unfilled required placeholders (default true); `placeholders` prints a value nobody gave as
 *   its label in brackets instead (a template's download, core/documents/templatePlaceholders.mts);
 *   `countWords` the viewer's slide count in the reader's words (format html; deckSlideCountWords)
 * @returns {Promise<any>} presentationRenderer's result plus `fill` and `deck`
 */
async function renderDeckDocument({
    document: doc, values = null, sectionOverrides = {}, format = 'pptx', orgId = null, marking = null,
    resolveImage = null, draft = null, assertFilled = true, placeholders = false, countWords = null,
} = /** @type {RenderDeckArgs} */ ({})) {
    const source = draft && typeof draft === 'object'
        ? { ...doc, ...(typeof draft.bodyHtml === 'string' ? { bodyHtml: draft.bodyHtml } : {}), settings: { ...(doc.settings || {}), ...(draft.settings || {}) } }
        : doc;
    const preview = placeholders ? require('./templatePlaceholders.mts').templatePreviewValues(source, values || {}) : null;
    const { deck, fill } = deckFromDocument(source, preview ? preview.values : values, { sectionOverrides });
    const checked = fill && preview ? require('./templatePlaceholders.mts').tolerateTemplateGaps(fill, preview.filled) : fill;
    if (checked && assertFilled) require('./documentContract').assertFinal(checked);

    const { renderPresentation } = featureModule('services/presentationRenderer');
    const out = await renderPresentation({
        deck,
        format,
        title: deck.title,
        orgId,
        houseStyle: source.settings && source.settings.houseStyle === false ? false : true,
        theme: deckOverridesOf(source),
        marking,
        resolveImage,
        countWords,
    });
    return { ...out, fill, deck };
}

/** Where a library document opens in the app. */
function deckDocumentUrl(id) {
    return `/app/studio/documents/${id}`;
}

/**
 * Keep a deck that was just built (by the chat, by an automation) in the library
 * as a presentation document, so it can be opened in Bee Flow, edited and
 * rebuilt later. Best effort: the file the caller made already exists, and a
 * library hiccup must not turn "here is your deck" into an error.
 *
 * @param {KeepDeckArgs} [args]  `userId` is the library owner; `deck` a normalised deck (renderPresentation
 *   returns it); `theme` the per-deck look overrides it was built with; `houseStyle` false = built
 *   without the house style; `copyOf` marks a copy of a chat's deck file, kept out of the list
 * @returns {Promise<{documentId:string, url:string, name:string}|null>}
 */
async function keepDeckInLibrary({ userId, deck, title = '', theme = null, houseStyle = true, description = '', source = '', copyOf = '' } = /** @type {KeepDeckArgs} */ ({})) {
    if (!userId || !deck) return null;
    try {
        const { deckToMarkdown } = require('./deckModel');
        const documentStore = require('../../stores/documentStore');
        const outline = deckToMarkdown(deck);
        const name = String(title || deck.title || 'Presentation').trim().slice(0, 200) || 'Presentation';
        const doc = await documentStore.createDocument({
            userId, name, docType: DECK_DOC_TYPE, description: String(description || '').slice(0, 2000), kind: 'document',
            bodyHtml: outline, css: '',
            settings: {
                ...(houseStyle === false ? { houseStyle: false } : {}),
                deck: theme && typeof theme === 'object' ? theme : {},
                ...(source ? { generatedFrom: { source, at: new Date().toISOString() } } : {}),
            },
        });
        // A chat's deck file is the person's file; this copy only draws its slides in the chat, out of the Documents list.
        if (copyOf) await documentStore.libraryFiles.markCopy(doc.id, userId, copyOf, { hidden: true });
        return { documentId: doc.id, url: deckDocumentUrl(doc.id), name: doc.name };
    } catch (e) {
        log.warn(`[deckDocument] the deck could not be kept in the library: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * The words of the count under the slides in the viewer, in the reader's language ("{count}" left in).
 * @param {string} userId  the reader
 */
async function deckSlideCountWords(userId) {
    const locale = await require('./serverNames.mts').readerLocale(userId);
    const { translate } = require('../../i18n/translate');
    const keep = { count: '{count}' };
    try {
        return { one: await translate(locale, 'doc_server.deck_slide_count_one', keep), other: await translate(locale, 'doc_server.deck_slide_count', keep) };
    } catch {
        return null;
    }
}

/**
 * What the viewer shows for a presentation without slides yet, in the reader's language.
 * @param {string} userId  the reader
 */
async function emptyDeckHtml(userId) {
    const text = await require('./serverNames.mts').serverName(userId, 'documents_editor.deck.empty');
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Presentation</title><style>html{background:#23262b}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:14px/1.5 system-ui,sans-serif;color:rgba(255,255,255,.6)}</style></head>'
        + '<body><p data-deck-empty="1">' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</p></body></html>';
}

/**
 * @typedef {{ userId?: string, title?: string, description?: string, source?: string,
 *   deck: ReturnType<typeof import('./deckModel').normalizeDeck>, theme?: object | null, houseStyle?: boolean, copyOf?: string }} KeepDeckArgs
 */

module.exports = { DECK_DOC_TYPE, isDeckDocument, deckOverridesOf, deckFromDocument, renderDeckDocument, keepDeckInLibrary, deckDocumentUrl, emptyDeckHtml, deckSlideCountWords };
