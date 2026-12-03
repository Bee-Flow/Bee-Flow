// @typecheck strict
'use strict';
/**
 * Pictures and PDFs with known metadata, for the tests of core/media/exifFacts.mts,
 * core/documents/ooxml/mediaStrip.mts and core/documents/pdfMeta.mts. Built in the test
 * (sharp, pdfkit, pdf-lib); every name in them is fictional.
 *
 *   jpegWithExif({ orientation?, gps?, xmp?, comment? })   JPEG: camera, artist, date, a GPS position
 *                          (52.375 N, 4.883333 E), XMP, optionally a rotation flag and a comment segment
 *   pngWithMetadata()      PNG: EXIF, an XMP packet and a text note, as chunks
 *   tiffWithMetadata()     TIFF (uncompressed grey, 4 x 4): make, artist, software and a GPS directory
 *   plainJpeg() / plainPng()   the same pictures with no metadata
 *   pdfWithInfo({ signed?, signatureField?, encrypted?, xmp?, form? })   PDF: an Info dictionary and, on request, an
 *                          XMP packet, a form text field, a signature field with a signature
 *                          value, or password protection
 *   KNOWN_PDF_INFO         the Info values pdfWithInfo writes
 */

const zlib = require('node:zlib');
const sharp = require('sharp');

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Quarterly plan</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>Ada Example</rdf:li></rdf:Seq></dc:creator><xmp:CreatorTool>Example Writer</xmp:CreatorTool><pdf:Producer>Example PDF</pdf:Producer></rdf:Description></rdf:RDF></x:xmpmeta>';

function base() {
    return sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } });
}

/** @returns {Promise<Buffer>} */
function plainJpeg() {
    return base().jpeg({ quality: 90 }).toBuffer();
}

/** @returns {Promise<Buffer>} */
function plainPng() {
    return base().png().toBuffer();
}

/**
 * @param {{ orientation?: number, gps?: boolean, xmp?: boolean, comment?: string }} [options]
 * @returns {Promise<Buffer>}
 */
async function jpegWithExif({ orientation, gps = true, xmp = true, comment } = {}) {
    /** @type {Record<string, Record<string, string>>} */
    const exif = {
        IFD0: { Make: 'ExampleCam', Model: 'EX-1', Software: 'Editor 1.0', Artist: 'Ada Example', DateTime: '2026:01:05 10:20:30' },
        IFD2: { DateTimeOriginal: '2026:01:05 10:20:30' },
    };
    if (gps) exif.IFD3 = { GPSLatitudeRef: 'N', GPSLatitude: '52/1 22/1 3000/100', GPSLongitudeRef: 'E', GPSLongitude: '4/1 53/1 0/1' };
    let pipeline = base().withExif(exif);
    if (xmp) pipeline = pipeline.withXmp(XMP);
    if (orientation) pipeline = pipeline.withMetadata({ orientation });
    const jpeg = await pipeline.jpeg({ quality: 90 }).toBuffer();
    return comment === undefined ? jpeg : withJpegComment(jpeg, comment);
}

/** A JPEG comment (COM) segment right after the start marker. @param {Buffer} jpeg @param {string} text */
function withJpegComment(jpeg, text) {
    const body = Buffer.from(text, 'latin1');
    const head = Buffer.from([0xff, 0xfe, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** @param {string} type @param {Buffer} data */
function pngChunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}

/** @returns {Promise<Buffer>} */
async function pngWithMetadata() {
    const png = await base().withExif({ IFD0: { Make: 'ExampleCam', Artist: 'Ada Example' } }).png().toBuffer();
    const iend = png.length - 12;
    const text = pngChunk('tEXt', Buffer.from('Author\0Ada Example', 'latin1'));
    const xmp = pngChunk('iTXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), Buffer.from(XMP, 'utf8')]));
    return Buffer.concat([png.subarray(0, iend), text, xmp, png.subarray(iend)]);
}

/**
 * A little-endian TIFF with the entries given (tag, type, count, value or offset).
 * @param {Array<[number, number, number, number]>} entries @param {Buffer} extra bytes placed after the directory
 */
function tiffDirectory(entries, extra) {
    const head = Buffer.alloc(2 + entries.length * 12 + 4);
    head.writeUInt16LE(entries.length, 0);
    [...entries].sort((a, b) => a[0] - b[0]).forEach(([tag, type, count, value], i) => {
        head.writeUInt16LE(tag, 2 + i * 12);
        head.writeUInt16LE(type, 4 + i * 12);
        head.writeUInt32LE(count, 6 + i * 12);
        if (type === 3 && count === 1) head.writeUInt16LE(value, 10 + i * 12);
        else head.writeUInt32LE(value, 10 + i * 12);
    });
    return Buffer.concat([head, extra]);
}

/** NUL-terminated text, padded to an even length; `count` is the length the directory entry states. @param {string} s */
function ascii(s) {
    const text = Buffer.from(`${s}\0`, 'latin1');
    const padded = Buffer.concat([text, Buffer.alloc(text.length % 2)]);
    return Object.assign(padded, { count: text.length });
}

/** @returns {Buffer} */
function tiffWithMetadata() {
    const pixels = Buffer.alloc(16, 128);
    // Layout: header (8), pixels (16), strings, GPS directory, IFD0.
    const makeAt = 8 + 16;
    const make = ascii('ExampleCam');
    const artistAt = makeAt + make.length;
    const artist = ascii('Ada Example');
    const softwareAt = artistAt + artist.length;
    const software = ascii('Editor 1.0');
    const gpsAt = softwareAt + software.length;
    const ratios = Buffer.alloc(48);
    [[52, 1], [22, 1], [3000, 100], [4, 1], [53, 1], [0, 1]].forEach(([n, d], i) => { ratios.writeUInt32LE(n, i * 8); ratios.writeUInt32LE(d, i * 8 + 4); });
    const gpsDirSize = 2 + 4 * 12 + 4;
    const gpsRatiosAt = gpsAt + gpsDirSize;
    const gpsDir = tiffDirectory([[1, 2, 2, 0x4e], [2, 5, 3, gpsRatiosAt], [3, 2, 2, 0x45], [4, 5, 3, gpsRatiosAt + 24]], ratios);
    const ifd0At = gpsAt + gpsDir.length;
    const ifd0 = tiffDirectory([
        [0x0100, 3, 1, 4], [0x0101, 3, 1, 4], [0x0102, 3, 1, 8], [0x0103, 3, 1, 1], [0x0106, 3, 1, 1], [0x0111, 4, 1, 8],
        [0x0115, 3, 1, 1], [0x0116, 3, 1, 4], [0x0117, 4, 1, 16],
        [0x010f, 2, make.count, makeAt], [0x013b, 2, artist.count, artistAt], [0x0131, 2, software.count, softwareAt], [0x8825, 4, 1, gpsAt],
    ], Buffer.alloc(0));
    const head = Buffer.alloc(8);
    head.write('II', 0, 'latin1');
    head.writeUInt16LE(42, 2);
    head.writeUInt32LE(ifd0At, 4);
    return Buffer.concat([head, pixels, make, artist, software, gpsDir, ifd0]);
}

const KNOWN_PDF_INFO = Object.freeze({
    Title: 'Quarterly plan', Author: 'Ada Example', Subject: 'Planning', Keywords: 'plan, budget', Creator: 'Example Writer', Producer: 'Example PDF',
});

/**
 * @param {{ signed?: boolean, signatureField?: boolean, encrypted?: boolean, xmp?: boolean, form?: boolean }} [options]
 * @returns {Promise<Buffer>}
 */
async function pdfWithInfo({ signed = false, signatureField = false, encrypted = false, xmp = false, form = false } = {}) {
    const PDFKit = require('pdfkit');
    const made = await new Promise((resolve, reject) => {
        const doc = new PDFKit({
            size: 'A4',
            info: { ...KNOWN_PDF_INFO, CreationDate: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), ModDate: new Date(Date.UTC(2026, 1, 3, 4, 5, 6)) },
            ...(encrypted ? { userPassword: 'secret', ownerPassword: 'owner' } : {}),
        });
        /** @type {Buffer[]} */
        const chunks = [];
        doc.on('data', (/** @type {Buffer} */ c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.text('Hello');
        doc.addPage();
        doc.text('Second page');
        doc.end();
    });
    if (encrypted || !(xmp || form || signed || signatureField)) return made;
    return decorate(made, { signed, signatureField, xmp, form });
}

/** XMP, a form field and a signature field added with pdf-lib. @param {Buffer} bytes @param {{ signed: boolean, signatureField: boolean, xmp: boolean, form: boolean }} what */
async function decorate(bytes, { signed, signatureField, xmp, form }) {
    const { PDFDocument, PDFName, PDFString, PDFHexString } = require('pdf-lib');
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    const ctx = pdf.context;
    if (xmp) pdf.catalog.set(PDFName.of('Metadata'), ctx.register(ctx.stream(XMP, { Type: 'Metadata', Subtype: 'XML' })));
    if (form) {
        const field = pdf.getForm().createTextField('name');
        field.setText('Ada Example');
        field.addToPage(pdf.getPage(0), { x: 50, y: 700, width: 100, height: 20 });
    }
    if (signed || signatureField) {
        const value = ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of('00') });
        const widget = { Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Signature1'), Rect: [0, 0, 0, 0] };
        const field = ctx.register(ctx.obj(signed ? { ...widget, V: ctx.register(value) } : widget));
        pdf.getPage(0).node.set(PDFName.of('Annots'), ctx.obj([field]));
        const acro = pdf.catalog.lookup(PDFName.of('AcroForm')) ?? null;
        if (acro && 'lookup' in acro) {
            const fields = /** @type {import('pdf-lib').PDFArray} */ (/** @type {import('pdf-lib').PDFDict} */ (acro).lookup(PDFName.of('Fields')));
            fields.push(field);
        } else {
            pdf.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [field], SigFlags: 3 }));
        }
    }
    return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

module.exports = { plainJpeg, plainPng, jpegWithExif, withJpegComment, pngWithMetadata, tiffWithMetadata, pdfWithInfo, KNOWN_PDF_INFO, XMP };
