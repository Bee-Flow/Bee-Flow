/**
 * Opening the zip of an Office package under the guards, before ./package.mts
 * builds its model.
 *
 *   1. the file size against OFFICE_EDIT_MAX_FILE_BYTES ('too_large');
 *   2. a CFB container is refused ('encrypted' or 'legacy_format', ./container.mts);
 *   3. the zip's own declarations (entry count, sizes, ratio) through
 *      core/documents/zipGuard.js openZipGuarded ('package_limits', 'not_office');
 *   4. every entry name checked (./partNames.mts) and no two entries with the same
 *      name, in any case ('unsafe_part_name');
 *   5. [Content_Types].xml read, then every XML part inflated as a stream under the
 *      part cap and the running package budget, and refused when it holds a
 *      DOCTYPE or an ENTITY ('xml_doctype'). Binary parts (images, vbaProject.bin)
 *      are not inflated here: they pass through to the written package as they
 *      are, still compressed, and are only inflated (under the same caps) when a
 *      caller reads them.
 */
import { createRequire } from 'node:module';
import { assertNotCompoundFile } from './container.mts';
import { CONTENT_TYPES_PART, contentTypeOf, parseContentTypes, type ContentTypes } from './contentTypes.mts';
import { officeError, OfficeFileError, toOfficeFileError } from './errors.mts';
import { exceeds, type OfficePackageCaps } from './limits.mts';
import { directoryNameProblem, partKey, partNameProblem } from './partNames.mts';
import { decodePart, hasDoctypeOrEntity, isXmlPart } from './xmlBytes.mts';

const nodeRequire = createRequire(import.meta.url);
const zipGuard = nodeRequire('../zipGuard.js') as typeof import('../zipGuard.js');

export type ZipEntry = import('../zipGuard.js').ZipEntry & {
    options: { compression: string | null };
    date: Date;
    unixPermissions: number | null;
    dosPermissions: number | null;
    _data: { compression?: { magic: string } } | null;
};
/** The opened zip, as ../zipGuard.js returns it (this file names no package: the frontend typecheck follows server test imports without server dependencies). */
export type ZipFile = Awaited<ReturnType<typeof zipGuard.openZipGuarded>>['zip'];
export type Compression = 'STORE' | 'DEFLATE';
export type ByteBudget = ReturnType<typeof zipGuard.createByteBudget>;

export interface ReadLimits extends OfficePackageCaps {
    maxFileBytes: number;
}

export interface OpenedZip {
    zip: ZipFile;
    /** Every entry name (directories included) in the order the zip holds them. */
    order: string[];
    /** File entries by name. */
    entries: Map<string, ZipEntry>;
    /** Inflated bytes of every XML part. */
    xmlBytes: Map<string, Buffer>;
    contentTypes: ContentTypes;
    budget: ByteBudget;
}

const STORE_MAGIC = '\x00\x00';
const MIB = 1024 * 1024;

/** The compression an entry was stored with; written back the same way. */
export function compressionOf(entry: ZipEntry): Compression {
    return entry._data?.compression?.magic === STORE_MAGIC ? 'STORE' : 'DEFLATE';
}

/** A name a JavaScript object would list first ("0", "12"), which would change the entry order. */
function isIndexLike(name: string): boolean {
    for (const ch of name) if (ch < '0' || ch > '9') return false;
    return name.length > 0;
}

function nameProblem(name: string, entry: ZipEntry & { unsafeOriginalName?: string }): string | null {
    // jszip resolves "." and ".." segments of a name on load and keeps the name the zip holds here.
    if (entry.unsafeOriginalName !== undefined && entry.unsafeOriginalName !== name) return 'name with "." or ".." segments';
    if (isIndexLike(name)) return 'name that is only digits';
    return entry.dir ? directoryNameProblem(name) : partNameProblem(name);
}

function checkNames(zip: ZipFile, buffer: Buffer): string[] {
    const order = Object.keys(zip.files);
    const seen = new Set<string>();
    for (const name of order) {
        const problem = nameProblem(name, zip.files[name] as ZipEntry);
        if (problem) throw officeError('unsafe_part_name', problem);
        const key = partKey(name);
        if (seen.has(key)) throw officeError('unsafe_part_name', 'two entries with the same name');
        seen.add(key);
    }
    const declared = zipGuard.declaredEntryCount(buffer);
    if (declared !== null && declared !== 0xffff && declared !== order.length) {
        throw officeError('unsafe_part_name', 'two entries with the same name');
    }
    return order;
}

/** Inflate one entry under the part cap and the package budget. */
export async function inflateEntry(entry: ZipEntry, limits: OfficePackageCaps, budget: ByteBudget): Promise<Buffer> {
    try {
        return await zipGuard.readEntryCapped(entry, { maxBytes: limits.maxPartBytes, budget });
    } catch (err) {
        throw toOfficeFileError(err);
    }
}

async function readXmlParts(entries: Map<string, ZipEntry>, types: ContentTypes, limits: OfficePackageCaps, budget: ByteBudget, skip: string): Promise<Map<string, Buffer>> {
    const out = new Map<string, Buffer>();
    for (const [name, entry] of entries) {
        if (name === skip || !isXmlPart(name, contentTypeOf(types, name))) continue;
        const bytes = await inflateEntry(entry, limits, budget);
        if (hasDoctypeOrEntity(bytes)) throw officeError('xml_doctype', name);
        out.set(name, bytes);
    }
    return out;
}

async function openGuarded(buffer: Buffer, limits: ReadLimits): Promise<ZipFile> {
    try {
        const opened = await zipGuard.openZipGuarded(buffer, { maxEntries: limits.maxEntries, maxTotalBytes: limits.maxTotalBytes });
        return opened.zip;
    } catch (err) {
        throw toOfficeFileError(err);
    }
}

/** The 'too_large' refusal, naming the limit in MB. */
export function fileTooLarge(limit: number): OfficeFileError {
    const mb = Math.max(1, Math.round(limit / MIB));
    return new OfficeFileError('too_large', `This file is larger than the ${mb} MB that can be changed here.`, `limit ${limit} bytes`);
}

/** Open and check a package; see the header for what is refused. */
export async function readPackageZip(buffer: Buffer, limits: ReadLimits): Promise<OpenedZip> {
    if (!Buffer.isBuffer(buffer)) throw officeError('not_office', 'not a buffer');
    if (exceeds(buffer.length, limits.maxFileBytes)) throw fileTooLarge(limits.maxFileBytes);
    assertNotCompoundFile(buffer);
    const zip = await openGuarded(buffer, limits);
    const order = checkNames(zip, buffer);
    const entries = new Map<string, ZipEntry>();
    for (const name of order) {
        const entry = zip.files[name] as ZipEntry;
        if (!entry.dir) entries.set(name, entry);
    }
    const typesName = order.find((n) => partKey(n) === partKey(CONTENT_TYPES_PART));
    if (!typesName) throw officeError('not_office', 'no content types part');
    const budget = zipGuard.createByteBudget(limits.maxTotalBytes, () => officeError('package_limits', 'total_too_large'));
    const typesBytes = await inflateEntry(entries.get(typesName) as ZipEntry, limits, budget);
    if (hasDoctypeOrEntity(typesBytes)) throw officeError('xml_doctype', typesName);
    const contentTypes = parseContentTypes(decodePart(typesBytes, typesName).text);
    const xmlBytes = await readXmlParts(entries, contentTypes, limits, budget, typesName);
    xmlBytes.set(typesName, typesBytes);
    return { zip, order, entries, xmlBytes, contentTypes, budget };
}
