// @typecheck strict
'use strict';
/**
 * Word documents for the formatting and picture tests of core/documents/ooxml/docx/, written with
 * the docx library in the test; nothing binary is committed.
 *
 *   messyDocx()        what "tidy up this document" meets: direct fonts, sizes and colours on many
 *                      runs, uneven spacing and indents, two headings per level, a bold and an
 *                      italic run, a hyperlink, a plain table with direct borders and a bold first
 *                      row, a header; every body paragraph has a w14:paraId (stable refs)
 *   longDocx(pages)    about `pages` pages of headings and body text with some direct formatting
 *                      and a table every few sections, for size checks of the styles view
 *   noHeaderDocx()     two headings and text, no header or footer
 *   pngOf(w, h)        a real PNG of w×h pixels (sharp), as the ImageData the engine takes
 */
const { editPart, withParaIds } = require('./ooxmlFixtures');

const WORDS = 'the quarterly figures show steady growth across every region while costs stayed level and the new office opened on time'.split(' ');

/** @param {number} n @param {number} seed */
function sentence(n, seed) {
    return Array.from({ length: n }, (_, k) => WORDS[(k * 7 + seed) % WORDS.length]).join(' ');
}

/** @typedef {{ font?: string, size?: number, color?: string, bold?: boolean, italics?: boolean, style?: string }} RunStyle */
const LOOKS = /** @type {RunStyle[]} */ ([
    { font: 'Arial', size: 24, color: '333333' },
    { font: 'Times New Roman', size: 22 },
    { font: 'Verdana', size: 21, color: '1F1F1F' },
    {},
]);
const SPACING = [{ before: 0, after: 360 }, { before: 120, after: 60 }, { after: 240, line: 360 }, { before: 240 }];

/** @returns {Promise<Buffer>} */
async function messyDocx() {
    const d = require('docx');
    const run = (/** @type {string} */ text, /** @type {RunStyle} */ look = {}) => new d.TextRun({ text, ...look });
    /** @type {import('docx').Paragraph[]} */
    const body = [];
    const heading = (/** @type {string} */ text, /** @type {1 | 2} */ level) => new d.Paragraph({
        heading: level === 1 ? d.HeadingLevel.HEADING_1 : d.HeadingLevel.HEADING_2,
        children: [run(text, level === 1 ? { font: 'Georgia', size: 34 } : {})],
    });
    body.push(heading('Annual report', 1));
    for (let n = 0; n < 4; n += 1) {
        body.push(new d.Paragraph({ spacing: SPACING[n], indent: n === 2 ? { left: 360 } : undefined, children: [run(`${sentence(14, n)} `, LOOKS[n]), run(sentence(6, n + 3), LOOKS[(n + 1) % 4])] }));
    }
    body.push(heading('Results', 2));
    body.push(new d.Paragraph({ children: [run('Revenue ', LOOKS[0]), run('grew', { ...LOOKS[0], bold: true }), run(' strongly', { ...LOOKS[1], italics: true }), run(' this year.', LOOKS[1])] }));
    body.push(new d.Paragraph({ children: [run('See ', LOOKS[2]), new d.ExternalHyperlink({ link: 'https://example.com', children: [run('the website', { style: 'Hyperlink', color: '0563C1' })] }), run(' for more.', LOOKS[2])] }));
    body.push(heading('Outlook', 2));
    body.push(new d.Paragraph({ spacing: { before: 480, after: 0 }, children: [run(sentence(18, 5), LOOKS[1])] }));
    const table = new d.Table({ rows: [['Region', 'Sales'], ['North', '12'], ['South', '9']].map((cells, r) => new d.TableRow({
        children: cells.map((c) => new d.TableCell({ children: [new d.Paragraph({ children: [run(c, { font: 'Arial', size: 20, bold: r === 0 })] })] })),
    })) });
    const doc = new d.Document({
        sections: [{
            headers: { default: new d.Header({ children: [new d.Paragraph('Report header')] }) },
            children: [...body, table, new d.Paragraph({ children: [run('Closing words.', LOOKS[0])] })],
        }],
    });
    return withParaIds(await d.Packer.toBuffer(doc));
}

/** @param {number} pages @returns {Promise<Buffer>} */
async function longDocx(pages = 30) {
    const d = require('docx');
    /** @type {Array<import('docx').Paragraph | import('docx').Table>} */
    const children = [];
    for (let section = 0; section < pages; section += 1) {
        children.push(new d.Paragraph({ heading: section % 3 === 0 ? d.HeadingLevel.HEADING_1 : d.HeadingLevel.HEADING_2, children: [new d.TextRun(`Section ${section + 1}`)] }));
        for (let n = 0; n < 8; n += 1) {
            const look = LOOKS[(section + n) % 4];
            children.push(new d.Paragraph({ spacing: SPACING[(section * n) % 4], children: [new d.TextRun({ text: sentence(70, section + n), ...look })] }));
        }
        if (section % 5 === 4) {
            children.push(new d.Table({ rows: [['Item', 'Value'], ['A', '1'], ['B', '2']].map((cells) => new d.TableRow({ children: cells.map((c) => new d.TableCell({ children: [new d.Paragraph(c)] })) })) }));
        }
    }
    const doc = new d.Document({ sections: [{ children }] });
    return withParaIds(await d.Packer.toBuffer(doc));
}

/** @returns {Promise<Buffer>} */
async function noHeaderDocx() {
    const d = require('docx');
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('First heading')] }),
        new d.Paragraph('Some text.'),
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Second heading')] }),
        new d.Paragraph('More text.'),
    ] }] });
    return withParaIds(await d.Packer.toBuffer(doc));
}

/**
 * A PNG of w×h pixels in two colours, as the engine's ImageData.
 * @param {number} w @param {number} h @param {string} [name]
 */
async function pngOf(w, h, name = 'picture.png') {
    const sharp = require('sharp');
    const bytes = await sharp({ create: { width: w, height: h, channels: 3, background: { r: 30, g: 90, b: 160 } } })
        .composite([{ input: { create: { width: Math.ceil(w / 2), height: h, channels: 3, background: { r: 240, g: 200, b: 40 } } }, left: 0, top: 0 }])
        .png().toBuffer();
    const sha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
    return { bytes: new Uint8Array(bytes), contentType: /** @type {'image/png'} */ ('image/png'), widthPx: w, heightPx: h, sha256, name };
}

module.exports = { messyDocx, longDocx, noHeaderDocx, pngOf, editPart };
