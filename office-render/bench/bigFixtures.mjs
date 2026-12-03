// @ts-check
/**
 * Large test files for the load benchmark, made like the small ones (src/fixtures.mjs): flat ODF written here,
 * saved as Office files by LibreOffice itself.
 *
 *   makeBigFixtures(soffice, dir) -> {
 *     bigDeck: 60 slides, each with a title, a text box and its own 1280x720 picture (.pptx),
 *     bigDoc:  about 30 pages of text with headings, a table every few pages and five pictures (.docx),
 *     bigBook: 4000 rows x 10 columns with a formula column, plus a summary sheet (.xlsx),
 *   }
 * The files are written once per directory; a second call with the same directory reuses them, so the runs
 * before and after a change convert the very same bytes.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { LOREM, flatDocument, runSoffice } from '../src/fixtures.mjs';
import { userInstallationArg } from '../src/profile.mjs';

/** A PNG of `w` x `h`: a colour gradient with some noise (so it compresses like a photo, not like a flat fill). */
export function picture(/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ seed) {
    let state = seed * 2654435761 >>> 0;
    const rand = () => { state = (state * 1664525 + 1013904223) >>> 0; return state >>> 24; };
    const raw = Buffer.alloc((w * 3 + 1) * h);
    const px = Buffer.alloc(w * 3);
    for (let y = 0; y < h; y++) {
        const row = y * (w * 3 + 1);
        raw[row] = 1; // PNG filter "Sub": each byte stored as the difference to the pixel on its left
        for (let x = 0; x < w; x++) {
            const noise = (x & 7) === 0 ? rand() & 7 : 0;
            px[x * 3] = (x * 255 / w + seed * 40 + noise) & 255;
            px[x * 3 + 1] = (y * 255 / h + noise) & 255;
            px[x * 3 + 2] = ((x + y) * 128 / (w + h) + seed * 17) & 255;
        }
        for (let i = 0; i < w * 3; i++) raw[row + 1 + i] = (px[i] - (i >= 3 ? px[i - 3] : 0)) & 255;
    }
    const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
    ]);
}

const image = (/** @type {Buffer} */ png, /** @type {string} */ frame) =>
    `<draw:frame ${frame}><draw:image><office:binary-data>${png.toString('base64')}</office:binary-data></draw:image></draw:frame>`;

export const BIG_DECK_SLIDES = 60;

function flatBigDeck() {
    const styles = '<office:automatic-styles>'
        + '<style:page-layout style:name="pm"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout>'
        + '</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm"/></office:master-styles>';
    const slides = Array.from({ length: BIG_DECK_SLIDES }, (_, i) => `<draw:page draw:name="s${i + 1}" draw:master-page-name="Default">`
        + `<draw:frame svg:x="1cm" svg:y="0.8cm" svg:width="26cm" svg:height="2cm"><draw:text-box><text:p>Slide ${i + 1}: market overview</text:p></draw:text-box></draw:frame>`
        + `<draw:frame svg:x="1cm" svg:y="3.2cm" svg:width="11cm" svg:height="11cm"><draw:text-box><text:p>${LOREM.repeat(3)}</text:p><text:p>${LOREM.repeat(2)}</text:p></draw:text-box></draw:frame>`
        + image(picture(1280, 720, i + 1), 'svg:x="13cm" svg:y="3.2cm" svg:width="14cm" svg:height="7.9cm"')
        + '</draw:page>').join('');
    return flatDocument('application/vnd.oasis.opendocument.presentation', `${styles}<office:body><office:presentation>${slides}</office:presentation></office:body>`);
}

function flatBigDoc() {
    const parts = [];
    for (let i = 1; i <= 330; i++) {
        if (i % 30 === 1) parts.push(`<text:h text:outline-level="1">Chapter ${Math.ceil(i / 30)}</text:h>`);
        parts.push(`<text:p>${i}. ${LOREM.repeat(3)}</text:p>`);
        if (i % 60 === 30) {
            const rows = Array.from({ length: 12 }, (_, r) => `<table:table-row>${Array.from({ length: 4 }, (_, c) => `<table:table-cell><text:p>${r * 4 + c}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('');
            parts.push(`<table:table table:name="T${i}"><table:table-column table:number-columns-repeated="4"/>${rows}</table:table>`);
        }
        if (i % 66 === 0) parts.push(`<text:p>${image(picture(800, 450, i), 'text:anchor-type="as-char" svg:width="14cm" svg:height="7.9cm"')}</text:p>`);
    }
    return flatDocument('application/vnd.oasis.opendocument.text', `<office:body><office:text>${parts.join('')}</office:text></office:body>`);
}

function flatBigBook(rows = 4000, cols = 10) {
    const cell = (/** @type {number} */ r, /** @type {number} */ c) => (c === 0
        ? `<table:table-cell office:value-type="string"><text:p>Item ${r}</text:p></table:table-cell>`
        : `<table:table-cell office:value-type="float" office:value="${(r * 7 + c * 13) % 1000}"><text:p>${(r * 7 + c * 13) % 1000}</text:p></table:table-cell>`);
    const body = Array.from({ length: rows }, (_, i) => {
        const r = i + 1;
        return `<table:table-row>${Array.from({ length: cols }, (_, c) => cell(r, c)).join('')}`
            + `<table:table-cell table:formula="of:=SUM([.B${r}:.J${r}])" office:value-type="float"/></table:table-row>`;
    }).join('');
    const summary = '<table:table table:name="Summary"><table:table-row>'
        + '<table:table-cell office:value-type="string"><text:p>Total</text:p></table:table-cell>'
        + `<table:table-cell table:formula="of:=SUM([Data.K1:.K${rows}])" office:value-type="float"/></table:table-row></table:table>`;
    return flatDocument('application/vnd.oasis.opendocument.spreadsheet',
        `<office:body><office:spreadsheet><table:table table:name="Data">${body}</table:table>${summary}</office:spreadsheet></office:body>`);
}

/** @param {string} soffice @param {string} dir */
export async function makeBigFixtures(soffice, dir) {
    const plan = [
        { key: 'bigDeck', flat: 'big-deck.fodp', make: flatBigDeck, to: 'pptx:Impress MS PowerPoint 2007 XML' },
        { key: 'bigDoc', flat: 'big-doc.fodt', make: flatBigDoc, to: 'docx:MS Word 2007 XML' },
        { key: 'bigBook', flat: 'big-book.fods', make: flatBigBook, to: 'xlsx:Calc MS Excel 2007 XML' },
    ];
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    /** @type {Record<string, string>} */
    const out = {};
    for (const { key, flat, make, to } of plan) {
        const target = path.join(dir, `${path.basename(flat, path.extname(flat))}.${to.split(':')[0]}`);
        const exists = await fs.stat(target).then(() => true, () => false);
        if (!exists) {
            const file = path.join(dir, 'src', flat);
            await fs.writeFile(file, make());
            await runSoffice(soffice, [userInstallationArg(path.join(dir, `profile-${key}`)), '--headless', '--norestore', '--convert-to', to, '--outdir', dir, file], dir);
        }
        out[key] = target;
    }
    return /** @type {{ bigDeck: string, bigDoc: string, bigBook: string }} */ (out);
}
