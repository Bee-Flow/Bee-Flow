/**
 * What an image file says about itself besides its pixels: size and format, which
 * metadata blocks it carries (EXIF, XMP, IPTC, ICC colour profile), the camera,
 * the capture date, the software, the person named as artist, and whether it
 * records where it was taken.
 *
 *   readImageFacts(buffer, { coordinates? })   facts of a JPEG, PNG, TIFF, WebP ... file; null when
 *                                              the bytes are no image sharp can read
 *   parseExif(bytes, { coordinates? })         the EXIF block (as sharp hands it over) read by a small
 *                                              reader of its own
 *
 * GPS: the facts say whether coordinates are present. They are given only when
 * the caller asks (`coordinates: true`), because a position is personal data.
 *
 * The EXIF reader only looks for the few tags above, follows at most the EXIF and
 * GPS sub-directories, reads at most MAX_ENTRIES entries per directory, and checks
 * every offset against the block: a truncated or hostile block gives fewer facts,
 * never an exception and never a read outside the block.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const MAX_ENTRIES = 1024;
const MAX_TEXT = 256;
const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1');

export interface Gps {
    /** The image records a position. */
    present: boolean;
    latitude?: number;
    longitude?: number;
    /** Metres above sea level. */
    altitude?: number;
}

export interface ExifFields {
    make?: string;
    model?: string;
    software?: string;
    artist?: string;
    copyright?: string;
    ownerName?: string;
    bodySerial?: string;
    orientation?: number;
    /** The time the picture was taken, as the camera wrote it ("2026-01-05T10:20:30"; no time zone). */
    capturedAt?: string;
    gps: Gps;
}

export interface ImageFacts extends ExifFields {
    format: string;
    width: number;
    height: number;
    hasExif: boolean;
    hasXmp: boolean;
    hasIptc: boolean;
    hasIcc: boolean;
    /** PNG text notes (author, comment, software ...); false for other formats. */
    hasTextNotes: boolean;
}

interface Entry {
    type: number;
    count: number;
    /** Offset of the entry's 4-byte value field. */
    valueAt: number;
}

const TYPE_SIZE: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

class Tiff {
    readonly #b: Buffer;
    readonly #le: boolean;

    constructor(bytes: Buffer, littleEndian: boolean) {
        this.#b = bytes;
        this.#le = littleEndian;
    }

    u16(at: number): number | null {
        if (at < 0 || at + 2 > this.#b.length) return null;
        return this.#le ? this.#b.readUInt16LE(at) : this.#b.readUInt16BE(at);
    }

    u32(at: number): number | null {
        if (at < 0 || at + 4 > this.#b.length) return null;
        return this.#le ? this.#b.readUInt32LE(at) : this.#b.readUInt32BE(at);
    }

    /** The data of an entry as [start, length], or null when it does not lie inside the block. */
    data(entry: Entry): [number, number] | null {
        const unit = TYPE_SIZE[entry.type];
        if (!unit || entry.count < 0) return null;
        const length = unit * entry.count;
        if (length > 0x100000) return null;
        const start = length <= 4 ? entry.valueAt : this.u32(entry.valueAt);
        if (start === null || start + length > this.#b.length) return null;
        return [start, length];
    }

    /** The entries of the directory at `offset`, by tag. */
    directory(offset: number | null): Map<number, Entry> {
        const out = new Map<number, Entry>();
        const count = offset === null ? null : this.u16(offset);
        if (offset === null || count === null) return out;
        for (let i = 0; i < Math.min(count, MAX_ENTRIES); i += 1) {
            const at = offset + 2 + i * 12;
            const tag = this.u16(at);
            const type = this.u16(at + 2);
            const n = this.u32(at + 4);
            if (tag === null || type === null || n === null) break;
            if (!out.has(tag)) out.set(tag, { type, count: n, valueAt: at + 8 });
        }
        return out;
    }

    text(entry: Entry | undefined): string | undefined {
        if (!entry || entry.type !== 2) return undefined;
        const range = this.data(entry);
        if (!range) return undefined;
        let end = range[0];
        while (end < range[0] + range[1] && this.#b[end] !== 0) end += 1;
        const value = this.#b.toString('latin1', range[0], Math.min(end, range[0] + MAX_TEXT)).trim();
        return value === '' ? undefined : printable(value);
    }

    number(entry: Entry | undefined): number | undefined {
        if (!entry || entry.count < 1) return undefined;
        if (entry.type === 3) return this.u16(entry.valueAt) ?? undefined;
        if (entry.type === 4) return this.u32(entry.valueAt) ?? undefined;
        if (entry.type === 1) return this.#b[entry.valueAt];
        return undefined;
    }

    /** The first `n` rational values of an entry as numbers. */
    rationals(entry: Entry | undefined, n: number): number[] | undefined {
        if (!entry || (entry.type !== 5 && entry.type !== 10) || entry.count < n) return undefined;
        const range = this.data(entry);
        if (!range) return undefined;
        const out: number[] = [];
        for (let i = 0; i < n; i += 1) {
            const num = this.u32(range[0] + i * 8);
            const den = this.u32(range[0] + i * 8 + 4);
            if (num === null || den === null || den === 0) return undefined;
            out.push(num / den);
        }
        return out;
    }

    pointer(entry: Entry | undefined): number | null {
        return entry && entry.type === 4 ? this.u32(entry.valueAt) : null;
    }

    firstByte(entry: Entry | undefined): number | undefined {
        return entry ? this.#b[entry.valueAt] : undefined;
    }
}

function printable(value: string): string {
    let out = '';
    for (const ch of value) if (ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f) out += ch;
    return out;
}

function isoDate(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const ok = raw.length === 19 && raw[4] === ':' && raw[7] === ':' && raw[10] === ' ' && raw[13] === ':' && raw[16] === ':';
    return ok ? `${raw.slice(0, 4)}-${raw.slice(5, 7)}-${raw.slice(8, 10)}T${raw.slice(11)}` : raw;
}

function degrees(dms: number[] | undefined, ref: string | undefined, negative: string): number | undefined {
    if (!dms) return undefined;
    const value = (dms[0] as number) + (dms[1] as number) / 60 + (dms[2] as number) / 3600;
    if (!Number.isFinite(value)) return undefined;
    return ref === negative ? -value : value;
}

function readGps(t: Tiff, offset: number | null, withCoordinates: boolean): Gps {
    const dir = t.directory(offset);
    const present = dir.has(2) && dir.has(4);
    if (!present || !withCoordinates) return { present };
    const latitude = degrees(t.rationals(dir.get(2), 3), t.text(dir.get(1)), 'S');
    const longitude = degrees(t.rationals(dir.get(4), 3), t.text(dir.get(3)), 'W');
    const gps: Gps = { present };
    if (latitude !== undefined && Math.abs(latitude) <= 90) gps.latitude = latitude;
    if (longitude !== undefined && Math.abs(longitude) <= 180) gps.longitude = longitude;
    const altitude = t.rationals(dir.get(6), 1)?.[0];
    if (altitude !== undefined) gps.altitude = t.firstByte(dir.get(5)) === 1 ? -altitude : altitude;
    return gps;
}

const IFD0_TEXT: ReadonlyArray<[number, 'make' | 'model' | 'software' | 'artist' | 'copyright']> = [
    [0x010f, 'make'], [0x0110, 'model'], [0x0131, 'software'], [0x013b, 'artist'], [0x8298, 'copyright'],
];

function fieldsOf(t: Tiff, ifd0: Map<number, Entry>, exif: Map<number, Entry>): Omit<ExifFields, 'gps'> {
    const out: Omit<ExifFields, 'gps'> = {};
    for (const [tag, key] of IFD0_TEXT) {
        const value = t.text(ifd0.get(tag));
        if (value !== undefined) out[key] = value;
    }
    const orientation = t.number(ifd0.get(0x0112));
    if (orientation !== undefined) out.orientation = orientation;
    const captured = isoDate(t.text(exif.get(0x9003)) ?? t.text(exif.get(0x9004)) ?? t.text(ifd0.get(0x0132)));
    if (captured) out.capturedAt = captured;
    const owner = t.text(exif.get(0xa430));
    if (owner) out.ownerName = owner;
    const serial = t.text(exif.get(0xa431));
    if (serial) out.bodySerial = serial;
    return out;
}

/** The facts in an EXIF block (with or without the leading "Exif" marker). Never throws. */
export function parseExif(bytes: Buffer, options: { coordinates?: boolean } = {}): ExifFields {
    const empty: ExifFields = { gps: { present: false } };
    try {
        const block = bytes.subarray(0, 4).equals(EXIF_PREFIX.subarray(0, 4)) ? bytes.subarray(EXIF_PREFIX.length) : bytes;
        const order = block.toString('latin1', 0, 2);
        if (block.length < 8 || (order !== 'II' && order !== 'MM')) return empty;
        const t = new Tiff(block, order === 'II');
        if (t.u16(2) !== 42) return empty;
        const ifd0 = t.directory(t.u32(4));
        const exif = t.directory(t.pointer(ifd0.get(0x8769)));
        return { ...fieldsOf(t, ifd0, exif), gps: readGps(t, t.pointer(ifd0.get(0x8825)), options.coordinates === true) };
    } catch {
        return empty;
    }
}

interface RawMetadata {
    format?: string;
    width?: number;
    height?: number;
    exif?: Buffer;
    xmp?: Buffer;
    iptc?: Buffer;
    icc?: Buffer;
}

type SharpFactory = (input: Buffer, options: { limitInputPixels: number; failOn: 'none' }) => { metadata(): Promise<RawMetadata> };

/** Pixels above this are not opened (an image that declares more is refused by the decoder). */
const MAX_PIXELS = 400_000_000;

function xmpHasPosition(xmp: Buffer | undefined): boolean {
    return xmp !== undefined && xmp.includes('GPSLatitude');
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_CHUNKS = 100_000;
const XMP_KEYWORD = Buffer.from('XML:com.adobe.xmp\0', 'latin1');

/** What the chunk headers of a PNG say it carries: an XMP packet, text notes, an EXIF chunk. Never reads past the file. */
function pngChunks(bytes: Buffer): { xmp: boolean; text: boolean; exif: boolean } {
    const out = { xmp: false, text: false, exif: false };
    if (bytes.length < 20 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return out;
    let at = 8;
    for (let n = 0; n < MAX_PNG_CHUNKS && at + 12 <= bytes.length; n += 1) {
        const length = bytes.readUInt32BE(at);
        const type = bytes.toString('latin1', at + 4, at + 8);
        if (type === 'eXIf') out.exif = true;
        if (type === 'tEXt' || type === 'zTXt') out.text = true;
        if (type === 'iTXt') {
            if (bytes.subarray(at + 8, at + 8 + XMP_KEYWORD.length).equals(XMP_KEYWORD)) out.xmp = true;
            else out.text = true;
        }
        if (type === 'IEND') break;
        at += 12 + length;
    }
    return out;
}

/** The EXIF fields of a TIFF file: its own directory is the EXIF structure. */
function tiffFields(bytes: Buffer, withCoordinates: boolean): ExifFields {
    return parseExif(bytes, { coordinates: withCoordinates });
}

function hasAnyField(f: ExifFields): boolean {
    return f.gps.present || [f.make, f.model, f.software, f.artist, f.copyright, f.ownerName, f.capturedAt].some((v) => v !== undefined);
}

/** The facts of an image file, or null when sharp cannot read it as an image. */
export async function readImageFacts(buffer: Buffer, options: { coordinates?: boolean } = {}): Promise<ImageFacts | null> {
    let raw: RawMetadata;
    try {
        const sharp = nodeRequire('sharp') as SharpFactory;
        raw = await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'none' }).metadata();
    } catch {
        return null;
    }
    if (!raw.format || !raw.width || !raw.height) return null;
    const png = raw.format === 'png' ? pngChunks(buffer) : { xmp: false, text: false, exif: false };
    let fields: ExifFields = raw.exif ? parseExif(raw.exif, options) : { gps: { present: false } };
    if (raw.format === 'tiff' && !raw.exif) fields = tiffFields(buffer, options.coordinates === true);
    if (xmpHasPosition(raw.xmp)) fields.gps.present = true;
    return {
        format: raw.format,
        width: raw.width,
        height: raw.height,
        hasExif: raw.exif !== undefined || png.exif || (raw.format === 'tiff' && hasAnyField(fields)),
        hasXmp: raw.xmp !== undefined || png.xmp,
        hasIptc: raw.iptc !== undefined,
        hasIcc: raw.icc !== undefined,
        hasTextNotes: png.text,
        ...fields,
    };
}
