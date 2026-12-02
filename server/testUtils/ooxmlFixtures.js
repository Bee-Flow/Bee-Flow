// @typecheck strict
'use strict';
/**
 * Office packages for the tests of core/documents/ooxml/, built in the test with
 * what the server already has. No binary fixture file is committed.
 *
 * Generators (each resolves to a Buffer):
 *   spreadsheetToolXlsx()   the create_spreadsheet writer: number formats, a conditional
 *                           format, a native chart on its own sheet, frozen header, formulas
 *   exceljsXlsx()           exceljs: merges, a defined name, data validation, a note, a hidden
 *                           sheet, a formula
 *   docxLibraryDocx()       the docx library: header and footer with a PAGE field, a table,
 *                           a tracked insertion and deletion, a comment, a numbered list
 *   pptxgenjsPptx()         pptxgenjs: two slides, notes, a table, a PNG image
 *   OOXML_FIXTURES          the four above by name, for tests that run over all of them
 *
 * Injections (jszip; each takes a package and resolves to a new Buffer; only the
 * parts they name change):
 *   injectParts(buffer, { set, remove, overrides, defaults })   the general tool
 *   withMacros(buffer)            a fake vbaProject.bin, the macro-enabled main content type,
 *                                 the bin Default and the vbaProject relationship
 *   withSignature(buffer)         _xmlsignatures (origin and one signature) with the
 *                                 package's signature-origin relationship
 *   withExternalRelationship(buffer, source, target)   a TargetMode="External" hyperlink
 *   withDoctype(buffer, part)     an entity-expansion DOCTYPE in front of one XML part
 *   zipWithEntries(entries)       a zip of exactly these entries (names as given)
 *
 * Other containers:
 *   cfbContainer({ encrypted })   a CFB file (SheetJS CFB writer); with encrypted, the
 *                                 EncryptionInfo and EncryptedPackage streams of a
 *                                 password-protected Office file
 *
 * Format modules add their own builders here, next to these.
 */

const JSZip = require('jszip');

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const OXML = 'application/vnd.openxmlformats-officedocument.';

/** @returns {Promise<Buffer>} */
async function spreadsheetToolXlsx() {
    const { buildSpreadsheetFile } = require('../integrations/spreadsheetTools');
    const built = /** @type {{ buffer?: Buffer, error?: string }} */ (await buildSpreadsheetFile({
        title: 'Hours',
        sheets: [
            {
                name: 'Hours',
                columns: ['Name', 'Hours', 'Rate', 'Total'],
                rows: [['Ann', 12, 40, { formula: '=B2*C2' }], ['Bob', 7, 55, { formula: '=B3*C3' }], ['Cas', 20, 35, { formula: '=B4*C4' }]],
                formats: [{ range: 'C', type: 'currency' }, { range: 'D', type: 'currency' }],
                conditionalFormats: [{ range: 'B2:B4', when: 'lessThan', value: 10, fill: 'red' }],
            },
            { name: 'Chart', charts: [{ type: 'bar', title: 'Total per person', dataRange: 'Hours!D2:D4', categoriesRange: 'Hours!A2:A4' }] },
        ],
    }));
    if (!built.buffer) throw new Error(`create_spreadsheet fixture: ${built.error}`);
    return built.buffer;
}

/** @returns {Promise<Buffer>} */
async function exceljsXlsx() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(['Item', 'Qty', 'Price', 'Total']);
    ws.addRow(['Pens', 3, 1.5, { formula: 'B2*C2' }]);
    ws.addRow(['Ink & paper <A4>', 2, 4.25, { formula: 'B3*C3' }]);
    ws.mergeCells('A5:D5');
    ws.getCell('A5').value = 'Merged note';
    ws.getCell('B2').dataValidation = { type: 'whole', operator: 'between', allowBlank: true, formulae: [0, 100] };
    ws.getCell('A2').note = 'Checked';
    wb.definedNames.add('Data!$D$2:$D$3', 'Totals');
    const hidden = wb.addWorksheet('Hidden');
    hidden.state = 'hidden';
    hidden.getCell('A1').value = 'secret';
    return Buffer.from(await wb.xlsx.writeBuffer());
}

/** @returns {Promise<Buffer>} */
async function docxLibraryDocx() {
    const d = require('docx');
    const date = '2026-01-01T00:00:00Z';
    const doc = new d.Document({
        comments: { children: [{ id: 0, author: 'Reviewer', date: new Date(date), children: [new d.Paragraph('Check this')] }] },
        numbering: { config: [{ reference: 'list', levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: '%1.', alignment: d.AlignmentType.START }] }] },
        sections: [{
            headers: { default: new d.Header({ children: [new d.Paragraph('Header text')] }) },
            footers: { default: new d.Footer({ children: [new d.Paragraph({ children: [new d.TextRun('Page '), new d.TextRun({ children: [d.PageNumber.CURRENT] })] })] }) },
            children: [
                new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Title & "quotes"')] }),
                new d.Paragraph({ children: [new d.CommentRangeStart(0), new d.TextRun('Commented text'), new d.CommentRangeEnd(0), new d.TextRun({ children: [new d.CommentReference(0)] })] }),
                new d.Paragraph({ children: [new d.TextRun('Kept '), new d.InsertedTextRun({ text: 'added', id: 1, author: 'Editor', date }), new d.DeletedTextRun({ text: 'removed', id: 2, author: 'Editor', date })] }),
                new d.Paragraph({ text: 'First item', numbering: { reference: 'list', level: 0 } }),
                new d.Table({ rows: [new d.TableRow({ children: [new d.TableCell({ children: [new d.Paragraph('A1')] }), new d.TableCell({ children: [new d.Paragraph('B1')] })] })] }),
            ],
        }],
    });
    return d.Packer.toBuffer(doc);
}

/** @returns {Promise<Buffer>} */
async function pptxgenjsPptx() {
    const PptxGenJS = /** @type {typeof import('pptxgenjs').default} */ (/** @type {unknown} */ (require('pptxgenjs')));
    const pres = new PptxGenJS();
    const first = pres.addSlide();
    first.addText('Quarterly review', { x: 0.5, y: 0.5, w: 8, h: 1 });
    first.addNotes('Speaker notes for slide one');
    first.addImage({ data: `image/png;base64,${PNG_1X1}`, x: 1, y: 2, w: 1, h: 1 });
    const second = pres.addSlide();
    second.addTable([[{ text: 'Region' }, { text: 'Sales' }], [{ text: 'North' }, { text: '12' }]], { x: 0.5, y: 0.5, w: 6 });
    return /** @type {Buffer} */ (await pres.write({ outputType: 'nodebuffer' }));
}

/** @type {Readonly<Record<string, () => Promise<Buffer>>>} */
const OOXML_FIXTURES = Object.freeze({
    'xlsx (create_spreadsheet)': spreadsheetToolXlsx,
    'xlsx (exceljs)': exceljsXlsx,
    'docx (docx library)': docxLibraryDocx,
    'pptx (pptxgenjs)': pptxgenjsPptx,
});

/**
 * @typedef {{ set?: Record<string, string | Buffer>, remove?: string[], overrides?: Record<string, string>, defaults?: Record<string, string> }} Injection
 *   set: parts to write (added or replaced); remove: parts to drop; overrides: part name to
 *   content type; defaults: extension to content type. Content types are edited as text.
 */

/** @param {string} types @param {string} xml */
function beforeTypesEnd(types, xml) {
    const at = types.lastIndexOf('</Types>');
    return types.slice(0, at) + xml + types.slice(at);
}

/**
 * @param {Buffer} buffer
 * @param {Injection} injection
 * @returns {Promise<Buffer>}
 */
async function injectParts(buffer, { set = {}, remove = [], overrides = {}, defaults = {} }) {
    const zip = await JSZip.loadAsync(buffer);
    for (const name of remove) zip.remove(name);
    for (const [name, data] of Object.entries(set)) zip.file(name, data, { createFolders: false, compression: 'DEFLATE' });
    const typesFile = zip.file('[Content_Types].xml');
    if (typesFile && (Object.keys(overrides).length || Object.keys(defaults).length)) {
        let types = await typesFile.async('string');
        for (const [ext, type] of Object.entries(defaults)) types = beforeTypesEnd(types, `<Default Extension="${ext}" ContentType="${type}"/>`);
        for (const [part, type] of Object.entries(overrides)) types = beforeTypesEnd(types, `<Override PartName="/${part}" ContentType="${type}"/>`);
        zip.file('[Content_Types].xml', types, { createFolders: false, compression: 'DEFLATE' });
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * A relationship added to the rels part of `source` ('' = the package).
 * @param {Buffer} buffer @param {string} relsPart @param {string} relationshipXml
 */
async function addRelationshipXml(buffer, relsPart, relationshipXml) {
    const zip = await JSZip.loadAsync(buffer);
    const file = zip.file(relsPart);
    const rels = file ? await file.async('string') : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const at = rels.lastIndexOf('</Relationships>');
    return injectParts(buffer, { set: { [relsPart]: rels.slice(0, at) + relationshipXml + rels.slice(at) } });
}

/** @type {Readonly<Record<string, { main: string, macroType: string, relsPart: string, vba: string }>>} */
const MACRO_FORMATS = Object.freeze({
    xlsx: { main: 'xl/workbook.xml', macroType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml', relsPart: 'xl/_rels/workbook.xml.rels', vba: 'xl/vbaProject.bin' },
    docx: { main: 'word/document.xml', macroType: 'application/vnd.ms-word.document.macroEnabled.main+xml', relsPart: 'word/_rels/document.xml.rels', vba: 'word/vbaProject.bin' },
    pptx: { main: 'ppt/presentation.xml', macroType: 'application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml', relsPart: 'ppt/_rels/presentation.xml.rels', vba: 'ppt/vbaProject.bin' },
});

/**
 * The macro-enabled twin of an .xlsx, .docx or .pptx: a fake vbaProject.bin (never run).
 * @param {Buffer} buffer @param {'xlsx' | 'docx' | 'pptx'} format
 */
async function withMacros(buffer, format) {
    const f = MACRO_FORMATS[format];
    const vba = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.from('Attribute VB_Name = "Module1"\nSub Auto_Open()\nEnd Sub\n')]);
    const injected = await injectParts(buffer, { set: { [f.vba]: vba }, overrides: { [f.main]: f.macroType }, defaults: { bin: 'application/vnd.ms-office.vbaProject' } });
    return addRelationshipXml(injected, f.relsPart, '<Relationship Id="rIdVba1" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>');
}

/** @param {Buffer} buffer */
async function withSignature(buffer) {
    const sig = '<?xml version="1.0" encoding="UTF-8"?>\n<Signature xmlns="http://www.w3.org/2000/09/xmldsig#" Id="idPackageSignature"><SignedInfo/><SignatureValue>AAAA</SignatureValue></Signature>';
    const originRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature" Target="sig1.xml"/></Relationships>';
    const injected = await injectParts(buffer, {
        set: { '_xmlsignatures/origin.sigs': Buffer.alloc(0), '_xmlsignatures/sig1.xml': sig, '_xmlsignatures/_rels/origin.sigs.rels': originRels },
        defaults: { sigs: 'application/vnd.openxmlformats-package.digital-signature-origin' },
        overrides: { '_xmlsignatures/sig1.xml': 'application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml' },
    });
    return addRelationshipXml(injected, '_rels/.rels', '<Relationship Id="rIdSig1" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/>');
}

/**
 * An external hyperlink relationship (never followed by the engine).
 * @param {Buffer} buffer @param {string} relsPart @param {string} target
 */
function withExternalRelationship(buffer, relsPart, target) {
    const escaped = target.split('&').join('&amp;').split('"').join('&quot;');
    return addRelationshipXml(buffer, relsPart, `<Relationship Id="rIdExt1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escaped}" TargetMode="External"/>`);
}

/**
 * An entity-expansion DOCTYPE put in front of the root element of `part`.
 * @param {Buffer} buffer @param {string} part
 */
async function withDoctype(buffer, part) {
    const zip = await JSZip.loadAsync(buffer);
    const file = zip.file(part);
    if (!file) throw new Error(`withDoctype: no ${part}`);
    const xml = await file.async('string');
    const bomb = '<!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>';
    const declEnd = xml.startsWith('<?xml') ? xml.indexOf('?>') + 2 : 0;
    return injectParts(buffer, { set: { [part]: xml.slice(0, declEnd) + bomb + xml.slice(declEnd) } });
}

/**
 * A zip holding exactly these entries, with the names as given (no folders added).
 * @param {Array<[string, string | Buffer]>} entries
 */
async function zipWithEntries(entries) {
    const zip = new JSZip();
    for (const [name, data] of entries) zip.file(name, data, { createFolders: false, compression: 'DEFLATE' });
    return zip.generateAsync({ type: 'nodebuffer' });
}

/** The parts of a minimal .xlsx, for zipWithEntries. @returns {Array<[string, string]>} */
function minimalXlsxEntries() {
    return [
        ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OXML}spreadsheetml.sheet.main+xml"/></Types>`],
        ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
        ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets/></workbook>'],
    ];
}

/**
 * A Compound File Binary container. With `encrypted`, the streams Office writes for a
 * password-protected file (their content is filler, not a real encryption).
 * @param {{ encrypted?: boolean }} [options]
 * @returns {Buffer}
 */
function cfbContainer({ encrypted = false } = {}) {
    const { CFB } = /** @type {{ CFB: any }} */ (require('@e965/xlsx'));
    const cfb = CFB.utils.cfb_new();
    if (encrypted) {
        CFB.utils.cfb_add(cfb, '/EncryptionInfo', Buffer.alloc(64, 1));
        CFB.utils.cfb_add(cfb, '/EncryptedPackage', Buffer.alloc(512, 2));
    } else {
        CFB.utils.cfb_add(cfb, '/WordDocument', Buffer.alloc(512, 3));
    }
    return Buffer.from(CFB.write(cfb, { type: 'buffer' }));
}

module.exports = {
    OOXML_FIXTURES,
    spreadsheetToolXlsx,
    exceljsXlsx,
    docxLibraryDocx,
    pptxgenjsPptx,
    injectParts,
    addRelationshipXml,
    withMacros,
    withSignature,
    withExternalRelationship,
    withDoctype,
    zipWithEntries,
    minimalXlsxEntries,
    cfbContainer,
};
