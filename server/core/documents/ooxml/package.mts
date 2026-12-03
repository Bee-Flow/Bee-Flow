/**
 * An Office package (.xlsx, .xlsm, .docx, .docm, .pptx, .pptm) opened for reading and
 * for edits that leave everything else as it was.
 *
 *   const pkg = await openPackage(buffer);            guards: ./packageReader.mts
 *   pkg.format                                        FormatInfo, from content types (./format.mts)
 *   pkg.sourceHash / packageHash(buffer)              sha256 (hex) of the bytes as opened
 *   pkg.partNames() / hasPart / resolvePart           parts in entry order; names match without case
 *   pkg.contentType(name) / contentTypes()            from [Content_Types].xml
 *   pkg.readText(name) / readXml(name)                an XML part's current text / span tree
 *   await pkg.readBytes(name)                         any part's current bytes (inflated under the caps)
 *   pkg.replaceText(name, text) / spliceText(name, splices) / replaceBytes(name, bytes)
 *   pkg.addPart(name, data, { contentType, relationship? })   with its content type (a Default for a
 *                                                     media extension, else an Override) and relationship
 *   pkg.removePart(name)                              with its Override, its own rels part and every
 *                                                     relationship that targets it
 *   pkg.relationships(source) / addRelationship / removeRelationship   (./rels.mts)
 *   pkg.changes()                                     { touched, added, removed }
 *   await pkg.toBuffer()                              the package written back
 *
 * Writing back: jszip passes an entry it was not asked to change through as its
 * original compressed bytes (same CRC, sizes, compression method, name and
 * date), in the same entry order. The zip headers around them are jszip's own
 * (it writes its own "version needed to extract" and "version made by" values, no
 * extra fields, and no data descriptors), so the container bytes can differ from
 * a package another zip writer made even where no part changed; the parts do not.
 * A changed part keeps its compression method and date; an added part is
 * deflated and takes the date of [Content_Types].xml, so the same edit of the
 * same file gives the same bytes. Folders are never added for a new part.
 *
 * Text edits are checked: the new text of an XML part must be well-formed and hold
 * no DOCTYPE (pass { verify: false } only for a part that is not XML to begin
 * with, such as legacy VML). Nothing in a package is ever executed or fetched:
 * vbaProject.bin and external relationships are carried, never run or followed.
 */
import { createHash } from 'node:crypto';
import {
    CONTENT_TYPES_PART, contentTypeOf, parseContentTypes, withDefault, withOverride, withoutOverride, type ContentTypes,
} from './contentTypes.mts';
import { officeError } from './errors.mts';
import { formatOf, isMainContentType, type FormatInfo } from './format.mts';
import { officeEditLimits, type OfficePackageCaps } from './limits.mts';
import { assertPartName, extensionOf, partKey } from './partNames.mts';
import {
    compressionOf, inflateEntry, readPackageZip, type ByteBudget, type Compression, type OpenedZip, type ReadLimits,
    type ZipEntry, type ZipFile,
} from './packageReader.mts';
import {
    addRelationship, readRelationships, relationshipsTo, relsPartFor, removeRelationship, REL_TYPES, STRICT_OFFICE_DOCUMENT,
    type NewRelationship, type Relationship, type RelsHost,
} from './rels.mts';
import { decodePart, encodeText, isXmlPart, type TextEncoding } from './xmlBytes.mts';
import { applySplices, parseXml, type Splice, type XmlDocument } from './xmlSpans.mts';

export type { FormatInfo, OfficeFamily, OfficeFormat } from './format.mts';

export interface OpenPackageOptions {
    /** Caps for this open; the environment (./limits.mts) gives the rest. */
    limits?: Partial<ReadLimits>;
}

export interface PackageChanges {
    /** Parts that existed and were changed. */
    touched: string[];
    /** Parts that were added. */
    added: string[];
    /** Parts that existed and were removed. */
    removed: string[];
}

export interface PartInfo {
    name: string;
    contentType: string | undefined;
    /** Unpacked size: declared by the zip for an unchanged part, actual for a changed one. */
    size: number;
    compression: Compression;
    xml: boolean;
    status: 'original' | 'touched' | 'added';
}

export interface AddPartOptions {
    contentType: string;
    /** Link the new part from `source` ('' = the package) with a relationship of `type`. */
    relationship?: { source: string; type: string; id?: string };
}

interface PartState {
    name: string;
    entry: ZipEntry | null;
    compression: Compression;
    /** Inflated bytes as read (XML parts at open, others on first read). */
    original: Buffer | null;
    /** New bytes of a changed or added part. */
    current: Buffer | null;
    text: string | null;
    encoding: TextEncoding;
    status: 'original' | 'touched' | 'added';
}

function declaredSize(entry: ZipEntry | null): number {
    const size = (entry as unknown as { _data?: { uncompressedSize?: number } } | null)?._data?.uncompressedSize;
    return typeof size === 'number' ? size : 0;
}

export class OoxmlPackage implements RelsHost {
    readonly format: FormatInfo;
    readonly sourceSize: number;
    /** sha256 (hex) of the bytes as opened: identifies the version an inspect result or an edit refers to. */
    readonly sourceHash: string;
    readonly #zip: ZipFile;
    readonly #order: string[];
    readonly #parts = new Map<string, PartState>();
    readonly #removed = new Set<string>();
    readonly #limits: OfficePackageCaps;
    readonly #budget: ByteBudget;
    readonly #addedDate: Date;

    constructor(opened: OpenedZip, limits: OfficePackageCaps, source: Buffer) {
        this.#zip = opened.zip;
        this.#order = [...opened.order];
        this.#limits = limits;
        this.#budget = opened.budget;
        this.sourceSize = source.length;
        this.sourceHash = packageHash(source);
        for (const [name, entry] of opened.entries) {
            entry.options.compression = compressionOf(entry);
            this.#parts.set(name, {
                name, entry, compression: compressionOf(entry), original: opened.xmlBytes.get(name) ?? null, current: null,
                text: null, encoding: 'utf8', status: 'original',
            });
        }
        const typesEntry = opened.entries.get(this.resolvePart(CONTENT_TYPES_PART) as string);
        this.#addedDate = typesEntry?.date instanceof Date ? typesEntry.date : new Date(0);
        this.format = detectFormat(this);
    }

    /** Part names (no folders) in entry order. */
    partNames(): string[] {
        return this.#order.filter((name) => this.#parts.has(name));
    }

    /** The name as the package spells it, for a name in any case or percent-encoding. */
    resolvePart(name: string): string | undefined {
        if (this.#parts.has(name)) return name;
        const key = partKey(name.startsWith('/') ? name.slice(1) : name);
        for (const existing of this.#parts.keys()) if (partKey(existing) === key) return existing;
        return undefined;
    }

    hasPart(name: string): boolean {
        return this.resolvePart(name) !== undefined;
    }

    #state(name: string): PartState {
        const resolved = this.resolvePart(name);
        if (resolved === undefined) throw officeError('part_missing', name);
        return this.#parts.get(resolved) as PartState;
    }

    contentTypes(): ContentTypes {
        return parseContentTypes(this.readText(CONTENT_TYPES_PART));
    }

    contentType(name: string): string | undefined {
        return contentTypeOf(this.contentTypes(), this.#state(name).name);
    }

    isXml(name: string): boolean {
        const state = this.#state(name);
        return isXmlPart(state.name, this.contentType(state.name));
    }

    partInfo(name: string): PartInfo {
        const s = this.#state(name);
        const size = s.current ? s.current.length : s.original ? s.original.length : declaredSize(s.entry);
        return { name: s.name, contentType: this.contentType(s.name), size, compression: s.compression, xml: this.isXml(s.name), status: s.status };
    }

    /** The current text of an XML part. */
    readText(name: string): string {
        const s = this.#state(name);
        if (s.text !== null) return s.text;
        const bytes = s.current ?? s.original;
        if (!bytes) throw officeError('not_xml', s.name);
        const { text, encoding } = decodePart(bytes, s.name);
        s.text = text;
        s.encoding = encoding;
        return text;
    }

    /** The span tree of an XML part's current text. */
    readXml(name: string): XmlDocument {
        const s = this.#state(name);
        return parseXml(this.readText(s.name), { partName: s.name });
    }

    /** The current bytes of any part. */
    async readBytes(name: string): Promise<Buffer> {
        const s = this.#state(name);
        if (s.current) return s.current;
        if (!s.original) s.original = await inflateEntry(s.entry as ZipEntry, this.#limits, this.#budget);
        return s.original;
    }

    #touch(s: PartState, bytes: Buffer, text: string | null): void {
        s.current = bytes;
        s.text = text;
        if (s.status === 'original') s.status = 'touched';
    }

    /** New text for an XML part, in the part's own encoding; checked to be well-formed unless verify is false. */
    replaceText(name: string, text: string, options: { verify?: boolean } = {}): void {
        const s = this.#state(name);
        if (s.text === null && (s.current || s.original)) this.readText(s.name);
        if (options.verify !== false) parseXml(text, { partName: s.name });
        this.#touch(s, encodeText(text, s.encoding), text);
    }

    /** Splices on the current text of an XML part (offsets into that text); returns the new text. */
    spliceText(name: string, splices: readonly Splice[], options: { verify?: boolean } = {}): string {
        const next = applySplices(this.readText(name), splices);
        this.replaceText(name, next, options);
        return next;
    }

    replaceBytes(name: string, bytes: Buffer): void {
        const s = this.#state(name);
        s.encoding = 'utf8';
        this.#touch(s, Buffer.from(bytes), null);
    }

    /**
     * A new part with its content type and, when asked, a relationship. The type comes from the extension's
     * Default when that gives it; a media part (image, audio, video) whose extension has no Default gets one
     * (added once, so later media of that kind need nothing); anything else gets an Override.
     */
    addPart(name: string, data: string | Buffer, options: AddPartOptions): { partName: string; relationshipId?: string } {
        assertPartName(name);
        if (this.hasPart(name)) throw officeError('part_exists', name);
        const text = typeof data === 'string' ? data : null;
        if (text !== null && isXmlPart(name, options.contentType)) parseXml(text, { partName: name });
        const bytes = text !== null ? encodeText(text, 'utf8') : Buffer.from(data as Buffer);
        this.#parts.set(name, { name, entry: null, compression: 'DEFLATE', original: null, current: bytes, text, encoding: 'utf8', status: 'added' });
        this.#order.push(name);
        this.#typeFor(name, options.contentType);
        if (!options.relationship) return { partName: name };
        const { source, type, id } = options.relationship;
        return { partName: name, relationshipId: this.addRelationship(source, { type, target: name, id }) };
    }

    #typeFor(name: string, contentType: string): void {
        const types = this.contentTypes();
        if (contentTypeOf(types, name) === contentType) return;
        const ext = extensionOf(name);
        if (ext && isMediaType(contentType) && !types.defaults.has(ext)) {
            this.replaceText(CONTENT_TYPES_PART, withDefault(this.readText(CONTENT_TYPES_PART), ext, contentType));
            return;
        }
        this.#setOverride(name, contentType);
    }

    #setOverride(name: string, contentType: string): void {
        this.replaceText(CONTENT_TYPES_PART, withOverride(this.readText(CONTENT_TYPES_PART), name, contentType));
    }

    /** Remove a part, its Override, its own relationships part and every relationship that targets it. */
    removePart(name: string, options: { keepRelationships?: boolean } = {}): { removedRelationships: Array<{ source: string; id: string }> } {
        const s = this.#state(name);
        const removedRelationships: Array<{ source: string; id: string }> = [];
        if (!options.keepRelationships) {
            for (const rel of relationshipsTo(this, s.name)) {
                if (removeRelationship(this, rel.source, rel.id)) removedRelationships.push({ source: rel.source, id: rel.id });
            }
            const ownRels = this.resolvePart(relsPartFor(s.name));
            if (ownRels) this.#drop(this.#state(ownRels));
        }
        const types = this.readText(CONTENT_TYPES_PART);
        const without = withoutOverride(types, s.name);
        if (without !== types) this.replaceText(CONTENT_TYPES_PART, without);
        this.#drop(s);
        return { removedRelationships };
    }

    #drop(s: PartState): void {
        this.#parts.delete(s.name);
        if (s.status !== 'added') this.#removed.add(s.name);
        const at = this.#order.indexOf(s.name);
        if (at >= 0) this.#order.splice(at, 1);
    }

    relationships(source: string): Relationship[] {
        return readRelationships(this, source);
    }

    addRelationship(source: string, rel: NewRelationship): string {
        return addRelationship(this, source, rel);
    }

    removeRelationship(source: string, id: string): boolean {
        return removeRelationship(this, source, id);
    }

    changes(): PackageChanges {
        const touched: string[] = [];
        const added: string[] = [];
        for (const name of this.partNames()) {
            const status = (this.#parts.get(name) as PartState).status;
            if (status === 'touched') touched.push(name);
            if (status === 'added') added.push(name);
        }
        return { touched, added, removed: [...this.#removed] };
    }

    /** The package as bytes: unchanged entries pass through as they were. */
    async toBuffer(): Promise<Buffer> {
        for (const name of this.#removed) this.#zip.remove(name);
        for (const s of this.#parts.values()) {
            if (!s.current) continue;
            const date = s.entry?.date instanceof Date ? s.entry.date : this.#addedDate;
            this.#zip.file(s.name, s.current, {
                binary: true, compression: s.compression, createFolders: false, date,
                unixPermissions: s.entry?.unixPermissions ?? undefined, dosPermissions: s.entry?.dosPermissions ?? undefined,
            });
        }
        return this.#zip.generateAsync({ type: 'nodebuffer' });
    }
}

function mainPartFromRels(pkg: OoxmlPackage): { part: string; strict: boolean } | null {
    const rel = pkg.relationships('').find((r) => r.type === REL_TYPES.officeDocument || r.type === STRICT_OFFICE_DOCUMENT);
    if (!rel || rel.partName === null) return null;
    const part = pkg.resolvePart(rel.partName);
    return part ? { part, strict: rel.type === STRICT_OFFICE_DOCUMENT } : null;
}

function mainPartFromOverrides(pkg: OoxmlPackage): string | null {
    for (const o of pkg.contentTypes().overrides.values()) {
        const part = pkg.resolvePart(o.partName);
        if (part && isMainContentType(o.contentType)) return part;
    }
    return null;
}

function detectFormat(pkg: OoxmlPackage): FormatInfo {
    const fromRels = mainPartFromRels(pkg);
    const part = fromRels?.part ?? mainPartFromOverrides(pkg);
    if (!part) throw officeError('not_office', 'no main part');
    return formatOf(part, pkg.contentType(part), fromRels?.strict ?? false);
}

function isMediaType(contentType: string): boolean {
    return contentType.startsWith('image/') || contentType.startsWith('audio/') || contentType.startsWith('video/');
}

/** sha256 (hex) of a package's bytes. */
export function packageHash(buffer: Buffer): string {
    return createHash('sha256').update(buffer).digest('hex');
}

/** Open an Office package; throws OfficeFileError (./errors.mts) for anything it refuses. */
export async function openPackage(buffer: Buffer, options: OpenPackageOptions = {}): Promise<OoxmlPackage> {
    const env = officeEditLimits();
    const limits: ReadLimits = { maxFileBytes: env.maxFileBytes, ...env.package, ...options.limits };
    const opened = await readPackageZip(buffer, limits);
    return new OoxmlPackage(opened, limits, buffer);
}
