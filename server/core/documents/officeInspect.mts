/**
 * office_inspect: what is in a file of the chat, as structure the AI can target an edit with.
 *
 *   view "metadata"  the document properties, the people named in them (authors, last modified
 *                    by, comment authors), custom properties, labels, picture EXIF; for a PDF its
 *                    Info and XMP, for a picture its EXIF. The only view that names people.
 *   view "overview"  the format's own overview (handler `<family>.inspect`) with the
 *                    non-personal facts of the metadata reader (macros, signed, protection,
 *                    hidden content, comments and tracked changes counted, external links counted)
 *   other views      passed to the format's inspect handler as they are (outline, slides, cells, styles,
 *                    and PowerPoint's layout: compact lines, scoped by slides / refs / fields); a PDF's
 *                    layout is page size, text area, fonts, colours and picture boxes (deps.pdfLayout)
 *
 * What the model reads holds no package hash (it acts on nothing by it).
 *
 * A format whose handlers are not registered (OOXML_HANDLERS) answers with a plain sentence.
 * Results are capped here (OFFICE_INSPECT_MAX_ROWS items per list, OFFICE_INSPECT_MAX_CHARS
 * characters), with `truncated: true` and a note on how to read further.
 */
import type { OoxmlJobRequest, OoxmlJobResult } from './ooxml/worker.mts';
import type { OfficeFlags } from './ooxml/flags.mts';
import type { OfficeMetadata } from './ooxml/metadata.mts';
import type { PdfMetadata } from './pdfMeta.mts';
import type { ImageFacts } from '../media/exifFacts.mts';
import type { ResolvedOfficeFile } from './officeFileRef.mts';

export interface InspectDeps {
    runJob(request: OoxmlJobRequest): Promise<OoxmlJobResult>;
    hasHandler(name: string): boolean;
    readPdfMetadata(bytes: Buffer): Promise<PdfMetadata>;
    readImageFacts(bytes: Buffer, options: { coordinates?: boolean }): Promise<ImageFacts | null>;
    /** A PDF's layout facts as compact lines (core/documents/pagePictures/pdfLayout.mts); absent = no layout view. */
    pdfLayout?(bytes: Buffer): Promise<string>;
    limits: { inspectMaxChars: number; inspectMaxRows: number };
}

type Result = Record<string, unknown>;

export const INSPECT_VIEWS = ['overview', 'metadata', 'outline', 'slides', 'layout', 'cells', 'styles'] as const;

/** The handler family of an Office format ("docm" is read by the Word handlers). */
export function handlerFamily(format: string | undefined): 'docx' | 'xlsx' | 'pptx' | null {
    if (format === 'docx' || format === 'docm') return 'docx';
    if (format === 'xlsx' || format === 'xlsm') return 'xlsx';
    if (format === 'pptx' || format === 'pptm') return 'pptx';
    return null;
}

const FAMILY_NOUN = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' } as const;

export function notRegisteredSentence(family: 'docx' | 'xlsx' | 'pptx', what: 'read' | 'change'): string {
    return what === 'read'
        ? `Reading the contents of ${FAMILY_NOUN[family]} files in detail is not available here yet; the overview and the metadata view work.`
        : `Changing the contents of ${FAMILY_NOUN[family]} files is not available here yet; their properties can be changed (set_properties, remove_personal_info).`;
}

/** The facts of the metadata reader that name nobody, for the overview. */
export function publicFacts(flags: OfficeFlags, metadata: OfficeMetadata): Result {
    const d = metadata.document;
    const counts = Object.fromEntries((['pages', 'words', 'slides', 'notes', 'hiddenSlides'] as const)
        .filter((k) => typeof d[k] === 'number').map((k) => [k, d[k]]));
    return {
        format: flags.format,
        template: flags.template,
        ...(d.application ? { application: d.application } : {}),
        ...counts,
        macros: flags.macros.present ? 'contains macros (kept as they are, never run)' : 'none',
        signed: flags.signed,
        protection: flags.protection,
        trackChangesOn: flags.trackRevisionsOn,
        comments: flags.comments.count,
        trackedChanges: flags.trackedChanges.count,
        hidden: flags.hidden,
        externalLinks: flags.external.total,
        embeddedObjects: flags.embedded.length,
        sensitivityLabels: flags.sensitivityLabels,
        personalMetadata: flags.personalMetadata,
    };
}

/** Lists cut to `maxRows` items, at any depth up to 4. */
function capLists(value: unknown, maxRows: number, depth: number, cut: { any: boolean }): unknown {
    if (depth > 4 || !value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        const kept = maxRows > 0 && value.length > maxRows ? value.slice(0, maxRows) : value;
        if (kept !== value) cut.any = true;
        return kept.map((v) => capLists(v, maxRows, depth + 1, cut));
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, capLists(v, maxRows, depth + 1, cut)]));
}

/** The longest list in a result (by its JSON size), halved, until the result fits `maxChars`. */
function fitChars(result: Result, maxChars: number): boolean {
    if (maxChars <= 0) return false;
    let cut = false;
    for (let round = 0; round < 40 && JSON.stringify(result).length > maxChars; round += 1) {
        let longest: { owner: Result; key: string; size: number } | null = null;
        for (const [key, v] of Object.entries(result)) {
            const size = Array.isArray(v) && v.length > 1 ? JSON.stringify(v).length : 0;
            if (size > (longest?.size ?? 0)) longest = { owner: result, key, size };
        }
        if (!longest) break;
        const list = longest.owner[longest.key] as unknown[];
        longest.owner[longest.key] = list.slice(0, Math.ceil(list.length / 2));
        cut = true;
    }
    return cut;
}

/** The result within the inspect caps, marked when something was left out. */
export function capInspectResult(result: Result, limits: InspectDeps['limits']): Result {
    const cut = { any: false };
    const capped = capLists(result, limits.inspectMaxRows, 0, cut) as Result;
    const halved = fitChars(capped, limits.inspectMaxChars);
    if (!cut.any && !halved) return capped;
    const note = 'Part of this result was left out to keep it short. Ask for less at a time: a range, a sheet, slides, or the cursor.';
    return { ...capped, truncated: true, truncatedNote: note };
}

async function metaOf(bytes: Buffer, deps: InspectDeps, images: boolean): Promise<{ metadata: OfficeMetadata; flags: OfficeFlags; sourceHash: string }> {
    const { result } = await deps.runJob({ handler: 'meta.inspect', buffer: bytes, args: { images } });
    return result as { metadata: OfficeMetadata; flags: OfficeFlags; sourceHash: string };
}

/** The arguments a format's inspect handler reads, as the call gave them. */
function viewArgs(args: Result, view: string): Result {
    const out: Result = { view };
    for (const key of ['sheet', 'range', 'from', 'slides', 'refs', 'fields', 'cursor']) {
        if (args[key] !== undefined && args[key] !== null && args[key] !== '') out[key] = args[key];
    }
    return out;
}

async function inspectPackage(bytes: Buffer, file: ResolvedOfficeFile, args: Result, view: string, deps: InspectDeps): Promise<Result> {
    if (view === 'metadata') {
        const { metadata, flags, sourceHash } = await metaOf(bytes, deps, true);
        return { view, format: flags.format, packageHash: sourceHash, metadata, flags };
    }
    if (view === 'overview') {
        const { metadata, flags, sourceHash } = await metaOf(bytes, deps, false);
        const family = handlerFamily(flags.format);
        const handler = family ? `${family}.inspect` : '';
        const own = family && deps.hasHandler(handler)
            ? (await deps.runJob({ handler, buffer: bytes, args: { view } })).result as Result
            : { note: notRegisteredSentence(family ?? 'xlsx', 'read') };
        return { ...own, view, format: flags.format, packageHash: sourceHash, facts: publicFacts(flags, metadata) };
    }
    const family = handlerFamily(file.format) ?? handlerFamily(((await deps.runJob({ handler: 'package.probe', buffer: bytes })).result as { format: { format: string } }).format.format);
    if (!family) return { error: 'This kind of Office file cannot be read here.' };
    if (!deps.hasHandler(`${family}.inspect`)) return { error: notRegisteredSentence(family, 'read') };
    const result = (await deps.runJob({ handler: `${family}.inspect`, buffer: bytes, args: viewArgs(args, view) })).result as Result;
    return view === 'cells' && hasPendingFormulas(result) ? { ...result, note: PENDING_FORMULAS } : result;
}

export const PENDING_FORMULAS = 'Formulas with value null have no stored result yet: they were affected by a change made here and are calculated when the file is opened in Excel or another office program. They are not empty.';

/** Whether a cells view holds a formula whose result was removed by an edit (it waits for a recalculation). */
function hasPendingFormulas(result: Result): boolean {
    const rows = Array.isArray(result.rows) ? result.rows as Array<{ cells?: Array<{ formula?: unknown; value?: unknown }> }> : [];
    return rows.some((r) => (r.cells ?? []).some((c) => typeof c.formula === 'string' && c.value === null));
}

async function inspectPdf(bytes: Buffer, view: string, deps: InspectDeps): Promise<Result> {
    const meta = await deps.readPdfMetadata(bytes);
    if (!meta.readable) return { error: 'This PDF is protected with a password, so it cannot be read.' };
    if (view === 'metadata') return { view, format: 'pdf', metadata: meta };
    if (view === 'layout' && deps.pdfLayout) return { view, format: 'pdf', layout: await deps.pdfLayout(bytes) };
    if (view !== 'overview') return { error: 'A PDF has the views "overview", "layout" and "metadata". Use read_file for its text.' };
    const { people: _people, customInfo: _custom, xmp, ...facts } = meta;
    const { creator: _creator, ...document } = facts.document;
    return { view, format: 'pdf', facts: { ...facts, document, xmpPresent: xmp.present, customInfoEntries: Object.keys(_custom).length } };
}

async function inspectImage(bytes: Buffer, view: string, deps: InspectDeps): Promise<Result> {
    const facts = await deps.readImageFacts(bytes, { coordinates: false });
    if (!facts) return { error: 'This picture could not be read.' };
    if (view === 'metadata') return { view, metadata: facts };
    if (view !== 'overview') return { error: 'A picture has the views "overview" and "metadata". Use view_image to look at it.' };
    return { view, facts: { format: facts.format, width: facts.width, height: facts.height, hasExif: facts.hasExif, hasXmp: facts.hasXmp, gpsPresent: facts.gps.present } };
}

/** Inspect one file. Refusals come back as { error } with a plain sentence. */
export async function inspectFile(file: ResolvedOfficeFile, bytes: Buffer, args: Result, deps: InspectDeps): Promise<Result> {
    const view = typeof args.view === 'string' && args.view ? args.view : 'overview';
    if (!(INSPECT_VIEWS as readonly string[]).includes(view)) return { error: `"${view}" is not a view. The views are: ${INSPECT_VIEWS.join(', ')}.` };
    let result: Result;
    if (file.kind === 'pdf') result = await inspectPdf(bytes, view, deps);
    else if (file.kind === 'image') result = await inspectImage(bytes, view, deps);
    else result = await inspectPackage(bytes, file, args, view, deps);
    if (typeof result.error === 'string') return result;
    const { packageHash: _hash, ...shown } = result;
    return capInspectResult({ file: { name: file.name, version: file.version }, ...shown }, deps.limits);
}
