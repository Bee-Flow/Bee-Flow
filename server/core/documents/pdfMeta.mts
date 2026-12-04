/**
 * What a PDF file says about itself, and changes to that.
 *
 *   readPdfMetadata(bytes)             the Info dictionary, the XMP packet, page count, whether the file is
 *                                      encrypted or signed, and whether it has a form or signature fields
 *                                      (read with pdf.js; nothing in the file is run)
 *   setPdfProperties(bytes, args)      title, subject, keywords, author, creator, producer written to the Info dictionary
 *   removePdfPersonalInfo(bytes)       author, creator, producer, custom Info entries and the XMP packet removed
 *   openForRewrite(bytes)              the file opened with pdf-lib for a rewrite, with the refusals below (also the
 *                                      page operations, ./pdfPages.mts)
 *
 * The two edits write the whole file again with pdf-lib (the bytes of the file change, its pages do not),
 * so they are refused, with a plain sentence, on a digitally signed or a password-protected PDF: a
 * rewrite breaks a signature, and an encrypted file cannot be rewritten without its password.
 * Both return the new bytes with a plain-words list of what changed; when nothing needed changing the
 * original bytes come back as they were.
 *
 * Text is read as text only. The caps (OFFICE_INSPECT_MAX_CHARS and _ROWS) apply as for Office files.
 */
import { createRequire } from 'node:module';
import { TextBudget } from './ooxml/metaText.mts';
import { hasPlaceholder } from './ooxml/propsEdit.mts';

const nodeRequire = createRequire(import.meta.url);

export type PdfRefusal = 'signed' | 'encrypted' | 'unreadable' | 'invalid_argument';

/** A request on a PDF that cannot be carried out; `message` is a plain sentence for the person. */
export class PdfMetaError extends Error {
    readonly code: PdfRefusal;

    constructor(code: PdfRefusal, message: string) {
        super(message);
        this.name = 'PdfMetaError';
        this.code = code;
    }
}

export interface PdfMetadata {
    /** False when the file could not be opened (a password is needed); only `encrypted` is then known. */
    readable: boolean;
    pages: number;
    encrypted: boolean;
    /** The file carries a digital signature. */
    signed: boolean;
    /** The file has a signature field (signed or not). */
    signatureFields: boolean;
    hasForm: boolean;
    formFields: number;
    document: {
        title?: string; subject?: string; keywords?: string; creator?: string; producer?: string;
        /** ISO 8601 where the file's date could be read, else as written. */
        creationDate?: string; modificationDate?: string; pdfVersion?: string;
    };
    people: { author?: string };
    /** Info dictionary entries that are not among the standard ones. */
    customInfo: Record<string, string>;
    xmp: { present: boolean; fields: Record<string, string> };
    truncated: boolean;
}

interface PdfjsDoc {
    numPages: number;
    getMetadata(): Promise<{ info?: Record<string, unknown>; metadata?: { get(name: string): unknown } | null }>;
    getFieldObjects(): Promise<Map<string, Array<{ type?: string }>> | Record<string, Array<{ type?: string }>> | null>;
}
interface PdfjsTask {
    promise: Promise<PdfjsDoc>;
    destroy(): Promise<void>;
}
interface PdfjsModule {
    getDocument(src: { data: Uint8Array; isEvalSupported: boolean; verbosity: number; useSystemFonts: boolean }): PdfjsTask;
}

/** A specifier in a `string` const so a program without the server's node_modules need not resolve it (as pdfFormFields.mts does). */
const PDFJS_SPECIFIER: string = 'pdfjs-dist/legacy/build/pdf.mjs';
const PDFJS_ERRORS_ONLY = 0;
let pdfjs: Promise<PdfjsModule> | null = null;

function loadPdfjs(): Promise<PdfjsModule> {
    pdfjs ||= import(PDFJS_SPECIFIER) as Promise<PdfjsModule>;
    return pdfjs;
}

type PdfLib = typeof import('pdf-lib');
function loadPdfLib(): PdfLib {
    return nodeRequire('pdf-lib') as PdfLib;
}

const SIGNATURE_MARK = Buffer.from('/ByteRange');
const STANDARD_INFO = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Trapped'];

/** A PDF date ("D:20260102030405+01'00'") as ISO 8601; the text as written when it is not that shape. */
export function pdfDateToIso(raw: string): string {
    const text = raw.startsWith('D:') ? raw.slice(2) : raw;
    for (let i = 0; i < Math.min(14, text.length); i += 1) if (text[i] as string < '0' || text[i] as string > '9') return raw;
    if (text.length < 8) return raw;
    const part = (from: number, to: number, fallback: string): string => (text.length >= to ? text.slice(from, to) : fallback);
    const date = `${text.slice(0, 4)}-${part(4, 6, '01')}-${part(6, 8, '01')}`;
    if (text.length < 12) return date;
    const time = `T${part(8, 10, '00')}:${part(10, 12, '00')}:${part(12, 14, '00')}`;
    const zone = text.slice(14);
    if (zone.startsWith('Z')) return `${date}${time}Z`;
    if ((zone.startsWith('+') || zone.startsWith('-')) && zone.length >= 3) {
        const minutes = zone.slice(4).split("'").join('').slice(0, 2);
        return `${date}${time}${zone.slice(0, 3)}:${minutes === '' ? '00' : minutes}`;
    }
    return `${date}${time}`;
}

/** pdf-lib refuses an encrypted file with an error whose message says so. */
export function isEncryptedError(err: unknown): boolean {
    return err instanceof loadPdfLib().EncryptedPDFError || String((err as { message?: unknown } | null)?.message).includes('is encrypted');
}

function textOf(value: unknown, budget: TextBudget): string | undefined {
    if (typeof value !== 'string' || value.trim() === '') return undefined;
    return budget.text(value);
}

/** The XMP fields reported, as written in the packet and as pdf.js names them. */
const XMP_FIELDS: ReadonlyArray<[string, string]> = [
    ['dc:title', 'dc:title'], ['dc:creator', 'dc:creator'], ['dc:description', 'dc:description'], ['dc:subject', 'dc:subject'],
    ['dc:publisher', 'dc:publisher'], ['dc:rights', 'dc:rights'], ['xmp:CreatorTool', 'xmp:creatortool'], ['xmp:CreateDate', 'xmp:createdate'],
    ['xmp:ModifyDate', 'xmp:modifydate'], ['pdf:Producer', 'pdf:producer'], ['pdf:Keywords', 'pdf:keywords'],
    ['xmpMM:DocumentID', 'xmpmm:documentid'], ['xmpMM:InstanceID', 'xmpmm:instanceid'],
];

function xmpFields(metadata: { get(name: string): unknown } | null | undefined, budget: TextBudget): Record<string, string> {
    const out: Record<string, string> = {};
    if (!metadata) return out;
    for (const [label, key] of XMP_FIELDS) {
        const value = metadata.get(key);
        if (value === undefined || value === null || value === '' || !budget.item('xmp')) continue;
        out[label] = budget.text(Array.isArray(value) ? value.map(String).join(', ') : String(value));
    }
    return out;
}

function customInfo(info: Record<string, unknown>, budget: TextBudget): Record<string, string> {
    const out: Record<string, string> = {};
    const custom = info.Custom;
    if (!custom || typeof custom !== 'object') return out;
    const entries = custom instanceof Map ? [...custom.entries()] : Object.entries(custom as Record<string, unknown>);
    for (const [key, value] of entries) {
        if (budget.item('customInfo')) out[budget.text(key)] = budget.text(String(value));
    }
    return out;
}

function countFields(objects: Awaited<ReturnType<PdfjsDoc['getFieldObjects']>>): { signature: boolean; fields: number } {
    const lists = objects ? (objects instanceof Map ? [...objects.values()] : Object.values(objects)) : [];
    let signature = false;
    let fields = 0;
    for (const widgets of lists) {
        if (widgets.some((w) => w.type === 'signature')) signature = true;
        else fields += 1;
    }
    return { signature, fields };
}

function isPasswordError(err: unknown): boolean {
    return (err as { name?: unknown } | null)?.name === 'PasswordException';
}

/** The facts of a PDF file. Throws PdfMetaError('unreadable') for bytes pdf.js cannot open. */
export async function readPdfMetadata(bytes: Buffer): Promise<PdfMetadata> {
    const budget = new TextBudget();
    const signed = bytes.includes(SIGNATURE_MARK);
    let doc: PdfjsDoc;
    const task = (await loadPdfjs()).getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: PDFJS_ERRORS_ONLY, useSystemFonts: false });
    try {
        doc = await task.promise;
    } catch (err) {
        await task.destroy().catch(() => undefined);
        if (isPasswordError(err)) {
            return { readable: false, pages: 0, encrypted: true, signed, signatureFields: false, hasForm: false, formFields: 0, document: {}, people: {}, customInfo: {}, xmp: { present: false, fields: {} }, truncated: false };
        }
        throw new PdfMetaError('unreadable', 'This PDF could not be read.');
    }
    try {
        const { info = {}, metadata } = await doc.getMetadata();
        const fields = countFields(await doc.getFieldObjects().catch(() => null));
        const date = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? budget.text(pdfDateToIso(v)) : undefined);
        const document: PdfMetadata['document'] = {};
        for (const [key, from] of [['title', 'Title'], ['subject', 'Subject'], ['keywords', 'Keywords'], ['creator', 'Creator'], ['producer', 'Producer'], ['pdfVersion', 'PDFFormatVersion']] as const) {
            const value = textOf(info[from], budget);
            if (value !== undefined) document[key] = value;
        }
        const created = date(info.CreationDate);
        const modified = date(info.ModDate);
        if (created) document.creationDate = created;
        if (modified) document.modificationDate = modified;
        const author = textOf(info.Author, budget);
        return {
            readable: true,
            pages: doc.numPages,
            encrypted: typeof info.EncryptFilterName === 'string' && info.EncryptFilterName !== '',
            signed,
            signatureFields: fields.signature || signed,
            hasForm: fields.fields > 0 || info.IsAcroFormPresent === true,
            formFields: fields.fields,
            document,
            people: author === undefined ? {} : { author },
            customInfo: customInfo(info, budget),
            xmp: { present: Boolean(metadata), fields: xmpFields(metadata, budget) },
            truncated: budget.truncated,
        };
    } finally {
        await task.destroy().catch(() => undefined);
    }
}

export type PdfDocument = import('pdf-lib').PDFDocument;

/** The document opened for a rewrite; refuses a signed or an encrypted file. */
export async function openForRewrite(bytes: Buffer): Promise<PdfDocument> {
    if (bytes.includes(SIGNATURE_MARK)) {
        throw new PdfMetaError('signed', 'This PDF is digitally signed. Changing it would break the signature, so it was left as it is.');
    }
    try {
        return await loadPdfLib().PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
        if (isEncryptedError(err)) throw new PdfMetaError('encrypted', 'This PDF is protected with a password. It cannot be changed without the password.');
        throw new PdfMetaError('unreadable', 'This PDF could not be read.');
    }
}

/** The Info dictionary of the document, created when the file has none. */
function infoDict(doc: PdfDocument): import('pdf-lib').PDFDict {
    const { PDFDict } = loadPdfLib();
    const ref = doc.context.trailerInfo.Info;
    const existing = ref ? doc.context.lookup(ref) : undefined;
    if (existing instanceof PDFDict) return existing;
    const created = doc.context.obj({});
    doc.context.trailerInfo.Info = doc.context.register(created);
    return created;
}

/**
 * An entry taken out of the Info dictionary together with the object that holds its value: a
 * writer that stores each value as its own object would otherwise leave the old value in the file.
 */
function dropInfoEntry(doc: PdfDocument, key: string): void {
    const { PDFName, PDFRef } = loadPdfLib();
    const info = infoDict(doc);
    const raw = info.get(PDFName.of(key));
    info.delete(PDFName.of(key));
    if (raw instanceof PDFRef) doc.context.delete(raw);
}

function infoText(doc: PdfDocument, key: string): string | null {
    const { PDFName, PDFString, PDFHexString } = loadPdfLib();
    const value = infoDict(doc).lookup(PDFName.of(key));
    return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null;
}

export interface PdfSetArgs {
    title?: string;
    subject?: string;
    keywords?: string;
    author?: string;
    creator?: string;
    producer?: string;
}

export interface PdfChange {
    property: string;
    before: string | null;
    after: string | null;
    action: 'added' | 'changed';
}

export interface PdfSetResult {
    bytes: Buffer;
    changes: PdfChange[];
    unchanged: string[];
    summary: string[];
    warnings: string[];
}

const SETTABLE: ReadonlyArray<[keyof PdfSetArgs, string]> = [
    ['title', 'Title'], ['subject', 'Subject'], ['keywords', 'Keywords'], ['author', 'Author'], ['creator', 'Creator'], ['producer', 'Producer'],
];

function validatedSet(args: unknown): Array<[string, string, string]> {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new PdfMetaError('invalid_argument', 'Give the properties to set as a list of names with values.');
    const given = args as Record<string, unknown>;
    for (const key of Object.keys(given)) {
        if (!SETTABLE.some(([name]) => name === key)) throw new PdfMetaError('invalid_argument', `The property "${key}" cannot be set on a PDF. The ones that can: title, subject, keywords, author, creator, producer.`);
    }
    const out: Array<[string, string, string]> = [];
    for (const [name, infoKey] of SETTABLE) {
        const value = given[name];
        if (value === undefined) continue;
        if (typeof value !== 'string') throw new PdfMetaError('invalid_argument', `The ${name} has to be text.`);
        if (hasPlaceholder(value)) throw new PdfMetaError('invalid_argument', `The ${name} still contains a privacy placeholder such as [person_1]. Give the real value.`);
        out.push([name, infoKey, value]);
    }
    return out;
}

/** Write properties to the Info dictionary; the XMP packet, when there is one, is not changed. */
export async function setPdfProperties(bytes: Buffer, args: unknown): Promise<PdfSetResult> {
    const wanted = validatedSet(args);
    const result: PdfSetResult = { bytes, changes: [], unchanged: [], summary: [], warnings: [] };
    const doc = await openForRewrite(bytes);
    const { PDFName, PDFHexString } = loadPdfLib();
    for (const [name, key, value] of wanted) {
        const before = infoText(doc, key);
        if (before === value) { result.unchanged.push(name); continue; }
        dropInfoEntry(doc, key);
        infoDict(doc).set(PDFName.of(key), PDFHexString.fromText(value));
        result.changes.push({ property: name, before, after: value, action: before === null ? 'added' : 'changed' });
        result.summary.push(`${before === null ? 'Added' : 'Changed'} the ${name}.`);
    }
    if (!result.changes.length) { result.summary.push('Nothing needed changing.'); return result; }
    if (doc.catalog.has(PDFName.of('Metadata'))) result.warnings.push('The file also holds XMP metadata, which was not changed and may still show the old values.');
    result.bytes = Buffer.from(await doc.save({ useObjectStreams: false }));
    return result;
}

export interface PdfRemoveResult {
    bytes: Buffer;
    removed: string[];
    left: string[];
}

function removeInfoEntries(doc: PdfDocument, removed: string[]): void {
    const names = infoDict(doc).keys().map((k) => k.decodeText());
    const drop = (key: string, sentence: string): void => {
        if (!names.includes(key)) return;
        dropInfoEntry(doc, key);
        removed.push(sentence);
    };
    drop('Author', 'Removed the author name.');
    drop('Creator', 'Removed the name of the program that made the content.');
    drop('Producer', 'Removed the name of the program that wrote the file.');
    const custom = names.filter((k) => !STANDARD_INFO.includes(k));
    for (const key of custom) dropInfoEntry(doc, key);
    if (custom.length) removed.push(custom.length === 1 ? 'Removed 1 custom Info entry.' : `Removed ${custom.length} custom Info entries.`);
}

function removeXmp(doc: PdfDocument, removed: string[]): void {
    const { PDFName, PDFRef } = loadPdfLib();
    const entry = doc.catalog.get(PDFName.of('Metadata'));
    if (!entry) return;
    doc.catalog.delete(PDFName.of('Metadata'));
    if (entry instanceof PDFRef) doc.context.delete(entry);
    removed.push('Removed the XMP metadata packet.');
}

/** Take the personal details out of the Info dictionary and remove the XMP packet. */
export async function removePdfPersonalInfo(bytes: Buffer): Promise<PdfRemoveResult> {
    const doc = await openForRewrite(bytes);
    const removed: string[] = [];
    removeInfoEntries(doc, removed);
    removeXmp(doc, removed);
    const left = [
        'The text, pictures and form values of the file were not changed: a name written in the content stays.',
        'The title, subject, keywords and the creation and modification dates were kept.',
        'Metadata attached to single pages or to pictures inside the file was not looked at.',
    ];
    if (!removed.length) return { bytes, removed, left };
    return { bytes: Buffer.from(await doc.save({ useObjectStreams: false })), removed, left };
}
