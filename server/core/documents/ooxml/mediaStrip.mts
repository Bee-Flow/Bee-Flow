/**
 * Metadata taken out of a picture inside an Office file (JPEG, PNG, TIFF), with the
 * picture itself unchanged.
 *
 *   stripImageMetadata(bytes)   'stripped' with the new bytes and what went, 'clean' when the
 *                               picture carries nothing to remove, or 'skipped' with the reason
 *
 * JPEG and PNG are cleaned by dropping whole segments or chunks (EXIF with the camera, date and
 * position; XMP; IPTC; comments; PNG text notes and time stamp) and copying every other byte as it
 * was, so the pixels cannot change. A TIFF has its metadata inside its directory structure and is
 * written again by sharp with lossless compression. A rotation flag is kept (as a minimal EXIF
 * block), so the picture is not shown turned. Every result is decoded and compared with the
 * original, pixel by pixel; one that differs is not used. Vector and other formats are never
 * touched. Malformed input is skipped, never repaired.
 */
import { createRequire } from 'node:module';
import { parseExif, readImageFacts } from '../../media/exifFacts.mts';

const nodeRequire = createRequire(import.meta.url);

export type StripResult =
    | { status: 'stripped'; bytes: Buffer; removed: string[] }
    | { status: 'clean' }
    | { status: 'skipped'; reason: string };

type Sharp = typeof import('sharp').default;

/** Pictures above this many pixels are not decoded for the comparison, so they are left as they are. */
const MAX_COMPARE_PIXELS = 40_000_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_EXIF = Buffer.from('Exif\0\0', 'latin1');
const JPEG_XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');
const JPEG_XMP_EXTENSION = Buffer.from('http://ns.adobe.com/xmp/extension/\0', 'latin1');
const JPEG_PHOTOSHOP = Buffer.from('Photoshop 3.0\0', 'latin1');

interface Stripped {
    bytes: Buffer;
    removed: string[];
}

const SKIP_MALFORMED = 'it could not be read safely';

function startsWithAt(b: Buffer, at: number, prefix: Buffer): boolean {
    return b.length >= at + prefix.length && b.subarray(at, at + prefix.length).equals(prefix);
}

/** An EXIF block that only says how the picture is rotated (big endian, one directory entry). */
function orientationOnlySegment(orientation: number): Buffer {
    const tiff = Buffer.alloc(8 + 2 + 12 + 4);
    tiff.write('MM', 0, 'latin1');
    tiff.writeUInt16BE(42, 2);
    tiff.writeUInt32BE(8, 4);
    tiff.writeUInt16BE(1, 8);
    tiff.writeUInt16BE(0x0112, 10);
    tiff.writeUInt16BE(3, 12);
    tiff.writeUInt32BE(1, 14);
    tiff.writeUInt16BE(orientation, 18);
    const body = Buffer.concat([JPEG_EXIF, tiff]);
    const head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([head, body]);
}

/** What a JPEG segment is, when it is one of the kinds that hold metadata. */
function jpegMetadataKind(b: Buffer, marker: number, payloadAt: number): 'EXIF' | 'XMP' | 'IPTC' | 'comment' | null {
    if (marker === 0xfe) return 'comment';
    if (marker === 0xe1) {
        if (startsWithAt(b, payloadAt, JPEG_EXIF)) return 'EXIF';
        if (startsWithAt(b, payloadAt, JPEG_XMP) || startsWithAt(b, payloadAt, JPEG_XMP_EXTENSION)) return 'XMP';
    }
    if (marker === 0xed && startsWithAt(b, payloadAt, JPEG_PHOTOSHOP)) return 'IPTC';
    return null;
}

interface JpegSegment {
    /** 'fill' is a padding byte, 'data' the start of the compressed picture (or its end), 'bare' a marker without length, 'segment' one with a length. */
    kind: 'fill' | 'data' | 'bare' | 'segment';
    marker: number;
    end: number;
}

/** The marker segment at `at`, or null when it runs past the file. */
function jpegSegmentAt(b: Buffer, at: number): JpegSegment | null {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] as number;
    if (marker === 0xff) return { kind: 'fill', marker, end: at + 1 };
    if (marker === 0xd9 || marker === 0xda) return { kind: 'data', marker, end: b.length };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return { kind: 'bare', marker, end: at + 2 };
    if (at + 4 > b.length) return null;
    const length = b.readUInt16BE(at + 2);
    return length < 2 || at + 2 + length > b.length ? null : { kind: 'segment', marker, end: at + 2 + length };
}

function stripJpeg(b: Buffer): Stripped | null {
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    const out: Buffer[] = [b.subarray(0, 2)];
    const removed = new Set<string>();
    let rotation = 1;
    let at = 2;
    while (at + 1 < b.length) {
        const seg = jpegSegmentAt(b, at);
        if (seg === null) return null;
        if (seg.kind === 'data') {
            out.push(b.subarray(at));
            return finishJpeg(out, removed, rotation);
        }
        const kind = seg.kind === 'segment' ? jpegMetadataKind(b, seg.marker, at + 4) : null;
        if (seg.kind !== 'fill' && kind === null) out.push(b.subarray(at, seg.end));
        if (kind !== null) removed.add(kind);
        if (kind === 'EXIF') rotation = Math.max(rotation, parseExif(b.subarray(at + 4, seg.end)).orientation ?? 1);
        at = seg.end;
    }
    return null;
}

function finishJpeg(parts: Buffer[], removed: Set<string>, rotation: number): Stripped {
    if (removed.has('EXIF') && rotation > 1 && rotation <= 8) parts.splice(1, 0, orientationOnlySegment(rotation));
    return { bytes: Buffer.concat(parts), removed: [...removed] };
}

const PNG_DROPPED: Readonly<Record<string, string>> = {
    eXIf: 'EXIF', iTXt: 'XMP and text notes', tEXt: 'text notes', zTXt: 'text notes', tIME: 'modification time',
};

function stripPng(b: Buffer): Stripped | { skipped: string } | null {
    if (b.length < 20 || !startsWithAt(b, 0, PNG_SIGNATURE)) return null;
    const out: Buffer[] = [b.subarray(0, 8)];
    const removed = new Set<string>();
    let at = 8;
    while (at + 12 <= b.length) {
        const length = b.readUInt32BE(at);
        const end = at + 12 + length;
        if (end > b.length) return null;
        const type = b.toString('latin1', at + 4, at + 8);
        const label = PNG_DROPPED[type];
        if (label !== undefined) {
            if (type === 'eXIf' && (parseExif(b.subarray(at + 8, at + 8 + length)).orientation ?? 1) > 1) return { skipped: 'it carries a rotation flag that would be lost' };
            removed.add(label);
        } else {
            out.push(b.subarray(at, end));
        }
        at = end;
        if (type === 'IEND') {
            out.push(b.subarray(at));
            return { bytes: Buffer.concat(out), removed: [...removed] };
        }
    }
    return null;
}

async function decoded(sharp: Sharp, bytes: Buffer): Promise<{ data: Buffer; width: number; height: number; channels: number } | null> {
    try {
        const { data, info } = await sharp(bytes, { limitInputPixels: MAX_COMPARE_PIXELS }).raw().toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height, channels: info.channels };
    } catch {
        return null;
    }
}

/** True when both files decode to the same pixels at the same size. */
async function samePixels(before: Buffer, after: Buffer): Promise<boolean | 'too_large'> {
    const sharp = nodeRequire('sharp') as Sharp;
    let size: number;
    try {
        const facts = await sharp(before, { limitInputPixels: false, failOn: 'none' }).metadata();
        size = (facts.width ?? 0) * (facts.height ?? 0);
    } catch {
        return false;
    }
    if (size > MAX_COMPARE_PIXELS) return 'too_large';
    const [a, b] = [await decoded(sharp, before), await decoded(sharp, after)];
    return Boolean(a && b && a.width === b.width && a.height === b.height && a.channels === b.channels && a.data.equals(b.data));
}

async function stripTiff(bytes: Buffer): Promise<Stripped | { skipped: string } | null> {
    const facts = await readImageFacts(bytes);
    if (!facts) return null;
    const present: string[] = [];
    if (facts.hasExif) present.push('EXIF');
    if (facts.hasXmp) present.push('XMP');
    if (facts.hasIptc) present.push('IPTC');
    if (!present.length) return { bytes, removed: [] };
    const sharp = nodeRequire('sharp') as Sharp;
    let pipeline = sharp(bytes, { limitInputPixels: MAX_COMPARE_PIXELS }).keepIccProfile();
    if ((facts.orientation ?? 1) > 1) pipeline = pipeline.withExif({ IFD0: { Orientation: String(facts.orientation) } });
    try {
        return { bytes: await pipeline.tiff({ compression: 'lzw' }).toBuffer(), removed: present };
    } catch {
        return null;
    }
}

function sniff(b: Buffer): 'jpeg' | 'png' | 'tiff' | null {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (startsWithAt(b, 0, PNG_SIGNATURE)) return 'png';
    const head = b.toString('latin1', 0, 4);
    return head === 'II*\0' || head === 'MM\0*' ? 'tiff' : null;
}

async function stripByFormat(bytes: Buffer, format: 'jpeg' | 'png' | 'tiff'): Promise<Stripped | { skipped: string } | null> {
    if (format === 'jpeg') return stripJpeg(bytes);
    return format === 'png' ? stripPng(bytes) : stripTiff(bytes);
}

export async function stripImageMetadata(bytes: Buffer): Promise<StripResult> {
    const format = sniff(bytes);
    if (!format) return { status: 'skipped', reason: 'it is not a JPEG, PNG or TIFF picture, so it was left as it is' };
    const result = await stripByFormat(bytes, format);
    if (result === null) return { status: 'skipped', reason: SKIP_MALFORMED };
    if ('skipped' in result) return { status: 'skipped', reason: result.skipped };
    if (!result.removed.length) return { status: 'clean' };
    const same = await samePixels(bytes, result.bytes);
    if (same === 'too_large') return { status: 'skipped', reason: 'it is too large to check after cleaning, so it was left as it is' };
    if (!same) return { status: 'skipped', reason: 'cleaning it would have changed the picture, so it was left as it is' };
    return { status: 'stripped', bytes: result.bytes, removed: result.removed };
}
