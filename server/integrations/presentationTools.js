// @typecheck strict
/**
 * Presentation Tools — the chat's way to hand the user a real .pptx.
 *
 * One tool, `create_presentation`, on the same footing as create_document: a
 * first-party artefact tool, injected for every signed-in user by
 * core/integrations/integrationTools.js (both chat runtimes build their tool
 * stack there) and dispatched by core/tools/toolDispatcher.js. It is NOT a
 * catalog integration — those are off for every org until an admin turns
 * them on, and "make me a deck" is not a connection to a third party.
 *
 * WHERE THE FILE GOES. The deck is uploaded under the caller's own storage
 * prefix (`users/<id>/presentations/`) and served by the existing storage
 * proxy, which already enforces the session, the prefix and a traversal guard
 * and sends the bytes as an attachment. No ledger row and no expiry: the
 * download link is what the model writes into the assistant message, exactly
 * like a generated image, and a link in the chat history that stops working
 * a week later would be worse than a few hundred kilobytes kept. Saving into
 * Nextcloud instead is the sibling tool `nextcloud_create_presentation`
 * (integrations/nextcloudFiles/officeDocuments.js). With `oneDrivePath` the
 * deck is also put in the user's OneDrive (officeFileDelivery.uploadToOneDrive,
 * as for a Word or Excel file); the download link stays either way.
 *
 * The deck grammar and every cap live in core/documents/deckModel.js; the
 * rendering in services/presentationRenderer.js. This file only owns the
 * tool schema, the storage key and the message back to the model.
 */

// Another feature's module, looked up by name (core/featureModules.js).
const { featureModule } = require('../core/featureModules');
const crypto = require('crypto');
const { DECK_INPUT_PROPERTIES } = require('../core/documents/deckModel');
const { DECK_THEME_INPUT_SCHEMA } = require('../core/documents/deckThemeOptions');
const log = require('../telemetry/log');
const { deckBuildSummary } = require('./presentationSummary.mts');

const PRESENTATION_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'create_presentation',
            description: 'Build a REAL PowerPoint deck (.pptx) in the organisation\'s house style — it opens in PowerPoint, Keynote, LibreOffice and Nextcloud Office. Use it whenever the user wants "a presentation", "slides", "a deck", "a pitch". Give the content as `slides` (structured, preferred: 3–6 bullets per slide plus speaker notes) or as `markdown` (an outline: "# " title once, "## " per slide, "- " bullets). THE COVER SLIDE IS MADE FROM `title` AND `subtitle`: never put a title slide in `slides`; the deck has slides.length + 1 slides, so "4 slides with a title slide" is `title` + 3 entries. SPEAKER NOTES: the `notes` of every slide, and the notes of the cover in `coverNotes`; when the user asks for notes, give them for every slide, the cover included. Returns { downloadUrl, filename, slideCount } and a message that says which slides have notes and which look was used: check both against what was asked; a second call with the same title replaces the first deck. A chat shows the deck as a card with Open and Download by itself. WHEN THE USER WANTS THE DECK IN NEXTCLOUD (names Nextcloud or a folder like /Presentations): pass `nextcloudPath` — the deck is saved THERE (parent folders are created; do not create them yourself) and the result has `webUrl` to give as "Open in Nextcloud Office". IN ONEDRIVE: pass `oneDrivePath`; the result then has `onedrive.webUrl` to give as "Open in OneDrive". If the user did not say where they want it, never ask first: build the download, and say in one short sentence that you can also save it to OneDrive or Nextcloud when you have those tools. Do NOT call create_presentation without nextcloudPath and then look for the file in Nextcloud. Images: only a Bee Flow storage URL (e.g. the imageUrl from generate_image) or a data: URL can be placed on a slide; remote pictures are not fetched. Cards: `cards` ({title, text, icon?} × 2–6; icons are Lucide names such as shield, users, workflow, chart-line, lock, cloud-off, rocket). Visuals: a slide may carry a `chart` (bar/column/line/area/pie/donut from labels + series, or rows), `stats` (up to four KPI tiles), `steps` (a timeline) or `style:"accent"` for an emphasis slide; `theme` sets the look (preset, colours, font, logo, footer) only when the user asks for another brand. Without a request the deck takes the organisation\'s house style (its template deck when it set one), else a neutral theme.',
            parameters: {
                type: 'object',
                properties: {
                    ...DECK_INPUT_PROPERTIES,
                    fileName: { type: 'string', description: 'Optional file name, e.g. "q3-review.pptx". Derived from the title when omitted.' },
                    nextcloudPath: { type: 'string', description: 'Save into the user\'s Nextcloud at this path — a folder ("/Presentations") or a file path ("/Presentations/q3-review.pptx"). Use it whenever the user mentions Nextcloud or a folder.' },
                    oneDrivePath: { type: 'string', description: 'Also save into the user\'s own OneDrive at this path — a folder ("/Presentations") or a file path. Only when the user asked for OneDrive.' },
                    templatePath: { type: 'string', description: 'With nextcloudPath: a .pptx in Nextcloud whose first two slides carry a design (a conference or client template) — the deck is built on its backgrounds and logo. ONLY when the user names that template deck; never pick one yourself because it is in a folder.' },
                    houseStyle: { type: 'boolean', description: "Defaults to TRUE — the organisation's colours, font, logo and footer. Pass false ONLY when the user explicitly asks for another brand or an unbranded deck." },
                    saveToLibrary: { type: 'boolean', description: 'Defaults to TRUE: the deck is also kept in Studio → Documents as an editable presentation the user can open in Bee Flow (the result has documentUrl). Pass false only when the user asks for a throwaway file.' },
                    theme: DECK_THEME_INPUT_SCHEMA,
                },
                required: ['title'],
            },
        },
    },
];

const PRESENTATION_TOOL_NAMES = new Set(PRESENTATION_TOOLS.map((t) => t.function.name));

/**
 * @param {string} toolName
 */
function isPresentationTool(toolName) {
    return PRESENTATION_TOOL_NAMES.has(toolName);
}

/**
 * A file name that is safe on disk, in a storage key and in a
 * Content-Disposition header. ASCII only: the proxy route derives the header
 * from the key, and a non-ASCII byte there is a header-encoding bug.
 * @param {string} raw
 * @param {string} [fallback]
 */
function safePresentationFileName(raw, fallback = 'presentation') {
    const base = String(raw || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\.pptx$/i, '')
        .replace(/[^A-Za-z0-9._ -]+/g, ' ')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/ /g, '-')
        .replace(/^[-.]+/, '')
        .replace(/[-.]+$/, '')
        .slice(0, 80);
    return `${base || fallback}.pptx`;
}

/**
 * With `oneDrivePath`, the built deck into the user's OneDrive; null without one.
 * @param {{ oneDrivePath?: string }} args
 * @param {{ userId?: string; orgId?: string | null; session?: Express.Session; provider?: string; }} ctx
 * @param {{ buffer: Buffer<ArrayBufferLike>; contentType: string; }} built
 * @param {string} filename
 */
async function saveToOneDrive(args, ctx, built, filename) {
    const { destinationPath, uploadToOneDrive } = require('./officeDestination');
    const path = destinationPath(args.oneDrivePath, 'pptx', filename);
    return path ? uploadToOneDrive(built, ctx, path) : null;
}

/** @param {Awaited<ReturnType<typeof saveToOneDrive>>} od */
function onedriveNote(od) {
    if (!od) return '';
    if (od.error) return ` It could NOT be saved to OneDrive (${od.error}) — tell the user.`;
    return ` Saved to OneDrive as ${od.path}${od.webUrl ? `: also give [Open in OneDrive](${od.webUrl})` : ''}.`;
}

const VISUAL_KEYS = ['table', 'chart', 'image', 'cards', 'stats', 'steps', 'columns', 'quote'];
const sameWords = (/** @type {unknown} */ a, /** @type {unknown} */ b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * The cover is made from the deck's title and subtitle. A first slide that only says the title again (at most one
 * line with it) is that cover written twice, which made every such deck one slide longer than asked: it is left out,
 * and its line becomes the subtitle when the deck has none.
 * @param {Record<string, unknown>[]} slides
 * @param {string} title
 * @returns {{ slides: Record<string, unknown>[], subtitle: string | null, coverNotes: string | null } | null}
 */
function withoutRepeatedCover(slides, title) {
    const first = slides[0];
    if (!title || slides.length < 2 || !first || typeof first !== 'object' || !sameWords(first.title, title)) return null;
    const bullets = Array.isArray(first.bullets) ? first.bullets : [];
    if (bullets.length > 1 || VISUAL_KEYS.some((k) => first[k])) return null;
    const line = bullets.length === 1 ? String(bullets[0]).trim() : (typeof first.body === 'string' ? first.body.trim() : '');
    // Its speaker notes are the cover's.
    const notes = typeof first.notes === 'string' && first.notes.trim() ? first.notes.trim() : null;
    return { slides: slides.slice(1), subtitle: line ? line.slice(0, 200) : null, coverNotes: notes };
}

/**
 * @param {{ slides?: object[], markdown?: string, title?: string, subtitle?: string, coverNotes?: string, houseStyle?: boolean, theme?: object|null, fileName?: string, saveToLibrary?: boolean, oneDrivePath?: string }} args   tool arguments
 * @param {{ userId?: string, orgId?: string|null, session?: Express.Session, provider?: string, incognito?: boolean,
 *   send?: (event: string, data: Record<string, unknown>) => void, storeBlank?: import('./blankOfficeDeliveryTypes.mts').BlankDelivery }} ctx
 */
async function executePresentationTool(args = {}, ctx = {}) {
    const userId = ctx.userId;
    if (!userId) return { error: 'No user context for the presentation tool.' };

    const hasSlides = Array.isArray(args.slides) && args.slides.length > 0;
    const hasMarkdown = typeof args.markdown === 'string' && args.markdown.trim().length > 0;
    if (!hasSlides && !hasMarkdown) {
        return { error: 'Give the deck content as `slides` (an array of { title, bullets, notes }) or as `markdown` (an outline with "## " per slide).' };
    }
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : '';
    const cover = hasSlides ? withoutRepeatedCover(/** @type {Record<string, unknown>[]} */ (args.slides), title) : null;
    if (cover) args = { ...args, slides: cover.slides, subtitle: args.subtitle || cover.subtitle || undefined, coverNotes: args.coverNotes || cover.coverNotes || undefined };

    const storageStore = require('../stores/storageStore');
    if (!ctx.storeBlank && ctx.incognito !== true && typeof storageStore.isAvailable === 'function' && !storageStore.isAvailable()) {
        return { error: 'File storage is not available on this server, so the deck cannot be kept. Ask an administrator to configure storage, or save the deck into Nextcloud with nextcloud_create_presentation.' };
    }

    // Art. 50(2): a chat deck is model output by definition; whether the org
    // marks it is the compliance feature's answer through the core port.
    let marking = null;
    try {
        const { resolveMarking } = require('../core/automationRunner/documentMarking');
        marking = await resolveMarking(ctx.orgId || null, { automationId: null, aiStepIds: [], provider: ctx.provider || 'chat' });
    } catch (e) {
        log.warn(`[PresentationTools] marking unavailable, rendering unmarked: ${/** @type {Error} */ (e).message}`);
    }

    const { renderPresentation, makeUserImageResolver } = featureModule('services/presentationRenderer');
    let out;
    try {
        out = await renderPresentation({
            deck: { title, subtitle: args.subtitle, coverNotes: args.coverNotes, ...(hasSlides ? { slides: args.slides } : { markdown: args.markdown }) },
            title,
            orgId: ctx.orgId || null,
            houseStyle: args.houseStyle !== false,
            theme: args.theme && typeof args.theme === 'object' ? args.theme : null,
            marking,
            resolveImage: makeUserImageResolver(userId),
        });
    } catch (e) {
        if (e && e.errorClass) return { error: /** @type {Error} */ (e).message };
        throw e;
    }

    const filename = safePresentationFileName(args.fileName || title);
    if (ctx.storeBlank) return ctx.storeBlank({ ...out, filename, summary: deckBuildSummary(out) });
    // Incognito: no object in storage and no copy in Documents; the deck goes to the browser on its card.
    if (ctx.incognito === true) return deliverIncognitoDeck(args, ctx, out, { title, filename });
    const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const key = storageStore.buildKey(userId, 'presentations', `${stamp}_${filename}`);
    await storageStore.uploadSealedFile(key, out.buffer, out.contentType, { type: 'ud', id: userId });
    const downloadUrl = storageStore.buildProxyUrl(key);

    // The same deck in the library, as a presentation document: openable in
    // Bee Flow without a download, editable, and rebuildable in another look.
    const kept = args.saveToLibrary === false ? null : await require('../core/documents/deckDocument').keepDeckInLibrary({
        userId, deck: out.deck, title: title || filename.replace(/\.pptx$/i, ''),
        theme: args.theme && typeof args.theme === 'object' ? args.theme : null, houseStyle: args.houseStyle !== false, source: 'create_presentation',
        // In a chat the deck file is the person's file (its card draws the slides from this copy): no second row in Documents.
        copyOf: ctx.session ? 'conversation' : '',
    });

    const onedrive = await saveToOneDrive(args, ctx, { buffer: out.buffer, contentType: out.contentType }, filename);
    const warn = out.warnings.length ? ` Notes: ${out.warnings.slice(0, 5).join('; ')}.` : '';
    return {
        success: true,
        downloadUrl,
        filename,
        size: out.buffer.length,
        slideCount: out.slideCount,
        houseStyle: out.houseStyle,
        marking: out.marking,
        warnings: out.warnings,
        ...(kept ? { documentId: kept.documentId, documentUrl: kept.url } : {}),
        ...(onedrive ? { onedrive } : {}),
        // The card the chat shows under the reply, whatever the model writes.
        file: { kind: 'presentation', name: filename, mimeType: out.contentType, size: out.buffer.length, slideCount: out.slideCount, url: downloadUrl, source: 'create_presentation', ...(kept ? { documentId: kept.documentId, documentUrl: kept.url } : {}) },
        message: `Presentation "${title || filename}" built: ${deckBuildSummary(out)}${kept ? ' It is also in Studio → Documents.' : ''} A chat shows it as a card with ${kept ? 'Open and ' : ''}Download, so write no link there; elsewhere give ${kept ? `[${kept.name}](${kept.url}) (the slides in Bee Flow) and ` : ''}the download link [${filename}](${downloadUrl}).${warn}${onedriveNote(onedrive)}`,
    };
}

/**
 * A deck built in an incognito chat: sent to the browser with its bytes (core/conversation/incognitoFile.mts),
 * stored nowhere. OneDrive, when the person named it, still gets it: that is where they asked it to go.
 * @param {{ oneDrivePath?: string }} args
 * @param {{ userId?: string, session?: Express.Session, send?: (event: string, data: Record<string, unknown>) => void }} ctx
 * @param {{ buffer: Buffer, contentType: string, slideCount: number, warnings: string[] }} out
 * @param {{ title: string, filename: string }} names
 */
async function deliverIncognitoDeck(args, ctx, out, { title, filename }) {
    const { sendIncognitoFile, incognitoFileMessage } = require('../core/conversation/incognitoFile.mts');
    const sent = sendIncognitoFile(ctx.send, { kind: 'presentation', name: filename, slideCount: out.slideCount, source: 'create_presentation' }, out.buffer, out.contentType);
    const onedrive = await saveToOneDrive(args, ctx, { buffer: out.buffer, contentType: out.contentType }, filename);
    const warn = out.warnings.length ? ` Notes: ${out.warnings.slice(0, 5).join('; ')}.` : '';
    return {
        success: sent,
        filename,
        size: out.buffer.length,
        slideCount: out.slideCount,
        ...(onedrive ? { onedrive } : {}),
        message: `${incognitoFileMessage('Presentation', title || filename, sent)} ${deckBuildSummary(out)}${warn}${onedriveNote(onedrive)}`,
    };
}

module.exports = {
    withoutRepeatedCover,
    PRESENTATION_TOOLS,
    isPresentationTool,
    executePresentationTool,
    safePresentationFileName,
};
