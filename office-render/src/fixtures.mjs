// @ts-check
/**
 * Test files for the self-test, the opt-in real conversion test and the benchmark, made without any library: flat ODF text
 * (one XML file) written here, then saved as .pptx / .docx / .xlsx by LibreOffice itself.
 *
 *   makeFixtures(soffice, dir) -> { deck: <10-slide .pptx, slide 4 hidden>, doc: <multi-page .docx>, book: <3-sheet .xlsx> }
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { userInstallationArg } from './profile.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" '
    + 'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
    + 'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" '
    + 'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"';

/** A flat ODF document of the given type around `inner`. */
export const flatDocument = (/** @type {string} */ mimetype, /** @type {string} */ inner) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<office:document ${NS} office:version="1.3" office:mimetype="${mimetype}">${inner}</office:document>\n`;

export const LOREM = 'The quarterly figures show steady growth in every region, with costs kept within the agreed budget. ';

export const DECK_SLIDES = 10;
export const HIDDEN_SLIDE = 4;

/** A 10-slide presentation; slide 4 is hidden. */
export function flatDeck() {
    const styles = '<office:automatic-styles>'
        + '<style:style style:name="shown" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="visible"/></style:style>'
        + '<style:style style:name="hidden" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="hidden"/></style:style>'
        + '<style:page-layout style:name="pm"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout>'
        + '</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm"/></office:master-styles>';
    const slides = Array.from({ length: DECK_SLIDES }, (_, i) => {
        const n = i + 1;
        return `<draw:page draw:name="s${n}" draw:master-page-name="Default" draw:style-name="${n === HIDDEN_SLIDE ? 'hidden' : 'shown'}">`
            + `<draw:frame svg:x="1cm" svg:y="1cm" svg:width="26cm" svg:height="2.5cm"><draw:text-box><text:p>Slide ${n}: results and next steps</text:p></draw:text-box></draw:frame>`
            + `<draw:frame svg:x="1cm" svg:y="4cm" svg:width="26cm" svg:height="10cm"><draw:text-box><text:p>${LOREM.repeat(4)}</text:p><text:p>${LOREM.repeat(3)}</text:p></draw:text-box></draw:frame>`
            + `<draw:rect svg:x="20cm" svg:y="12cm" svg:width="6cm" svg:height="2.5cm"/>`
            + '</draw:page>';
    }).join('');
    return flatDocument('application/vnd.oasis.opendocument.presentation', `${styles}<office:body><office:presentation>${slides}</office:presentation></office:body>`);
}

/** A text document of about fifty pages. */
export function flatText(paragraphs = 600) {
    const body = Array.from({ length: paragraphs }, (_, i) => `<text:p>${i + 1}. ${LOREM.repeat(3)}</text:p>`).join('');
    return flatDocument('application/vnd.oasis.opendocument.text', `<office:body><office:text>${body}</office:text></office:body>`);
}

/** A workbook of three sheets, 500 rows by 12 columns of numbers each. */
export function flatSheet(sheets = 3, rows = 500, cols = 12) {
    const row = (/** @type {number} */ r) => `<table:table-row>${Array.from({ length: cols }, (_, c) => {
        const v = r * (c + 1);
        return `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`;
    }).join('')}</table:table-row>`;
    const tables = Array.from({ length: sheets }, (_, s) =>
        `<table:table table:name="Sheet${s + 1}">${Array.from({ length: rows }, (_, r) => row(r + 1)).join('')}</table:table>`).join('');
    return flatDocument('application/vnd.oasis.opendocument.spreadsheet', `<office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body>`);
}

/** Run soffice once and wait for it. @param {string} soffice @param {string[]} args @param {string} home */
export function runSoffice(soffice, args, home) {
    return new Promise((resolve, reject) => {
        const child = spawn(soffice, args, { stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8' } });
        child.on('error', reject);
        child.on('exit', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`soffice exited with ${code}`))));
    });
}

/**
 * Write the flat files and let LibreOffice save them as Office files.
 * @param {string} soffice
 * @param {string} dir
 */
export async function makeFixtures(soffice, dir) {
    const src = path.join(dir, 'src');
    await fs.mkdir(src, { recursive: true });
    const plan = [
        { key: 'deck', flat: 'deck.fodp', text: flatDeck(), to: 'pptx:Impress MS PowerPoint 2007 XML' },
        { key: 'doc', flat: 'doc.fodt', text: flatText(), to: 'docx:MS Word 2007 XML' },
        { key: 'book', flat: 'book.fods', text: flatSheet(), to: 'xlsx:Calc MS Excel 2007 XML' },
    ];
    /** @type {Record<string, string>} */
    const out = {};
    for (const { key, flat, text, to } of plan) {
        const file = path.join(src, flat);
        await fs.writeFile(file, text);
        const profile = path.join(dir, `fixture-profile-${key}`);
        await runSoffice(soffice, [userInstallationArg(profile), '--headless', '--norestore', '--convert-to', to, '--outdir', dir, file], dir);
        out[key] = path.join(dir, `${path.basename(flat, path.extname(flat))}.${to.split(':')[0]}`);
    }
    return /** @type {{ deck: string, doc: string, book: string }} */ (out);
}

/** The page count of a PDF: the largest /Count in its page tree (LibreOffice writes it uncompressed). @param {Buffer} pdf */
export function pdfPageCount(pdf) {
    const text = pdf.toString('latin1');
    let max = 0;
    let at = text.indexOf('/Count');
    while (at >= 0) {
        const n = Number.parseInt(text.slice(at + 6, at + 20).trim(), 10);
        if (Number.isFinite(n) && n > max) max = n;
        at = text.indexOf('/Count', at + 6);
    }
    return max;
}
