// @typecheck strict
'use strict';
/**
 * Office packages with known metadata, for the tests of the metadata reader and of
 * the personal-information operations (core/documents/ooxml/metadata.mts, flags.mts,
 * personalInfo.mts). Built from the generators of ooxmlFixtures.js plus injected parts;
 * every name in them is fictional (example.invalid addresses).
 *
 *   withDocProps(buffer, { core, app, custom })   core.xml, app.xml and custom.xml with these values
 *                         (parts the package lacks are added with their relationship and content type)
 *   docxWithPeople()      docx: comments and tracked changes by two authors, a people part,
 *                         track revisions on, docProps with known values
 *   xlsxWithPeople()      xlsx: comments by two authors, a persons part, a file-sharing user,
 *                         docProps with known values
 *   pptxWithPeople()      pptx: comment authors (older and newer kind), the second slide hidden
 *   xlsxWithFlags()       xlsx: protected sheet, locked workbook structure, hidden rows and columns,
 *                         a hidden sheet
 *   withVbaSignature / withExternalWorkbookLink / withEmbedded / withMedia   single additions
 */

const JSZip = require('jszip');
const F = require('./ooxmlFixtures');

const NS_APP = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
const NS_VT = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const NS_CUSTOM = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const OXML = 'application/vnd.openxmlformats-officedocument.';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

/** @param {string} s */
function esc(s) {
    return s.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
}

/** @type {Readonly<Record<string, string>>} */
const CORE_NAMES = Object.freeze({
    title: 'dc:title', subject: 'dc:subject', creator: 'dc:creator', description: 'dc:description', language: 'dc:language',
    keywords: 'cp:keywords', lastModifiedBy: 'cp:lastModifiedBy', revision: 'cp:revision', lastPrinted: 'cp:lastPrinted',
    category: 'cp:category', contentStatus: 'cp:contentStatus', created: 'dcterms:created', modified: 'dcterms:modified',
});

/** @param {Record<string, string>} values */
function coreXml(values) {
    const body = Object.entries(values).map(([key, value]) => {
        const name = CORE_NAMES[key];
        const type = name.startsWith('dcterms:') ? ' xsi:type="dcterms:W3CDTF"' : '';
        return `<${name}${type}>${esc(value)}</${name}>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${body}</cp:coreProperties>`;
}

/** @param {Record<string, string | number | string[]>} values */
function appXml(values) {
    const body = Object.entries(values).map(([name, value]) => {
        if (!Array.isArray(value)) return `<${name}>${esc(String(value))}</${name}>`;
        const items = value.map((v) => `<vt:lpstr>${esc(v)}</vt:lpstr>`).join('');
        return `<${name}><vt:vector size="${value.length}" baseType="lpstr">${items}</vt:vector></${name}>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="${NS_APP}" xmlns:vt="${NS_VT}">${body}</Properties>`;
}

/** @param {Array<{ name: string, value: string, type?: string }>} props */
function customXml(props) {
    const body = props.map((p, i) => `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${esc(p.name)}"><vt:${p.type ?? 'lpwstr'}>${esc(p.value)}</vt:${p.type ?? 'lpwstr'}></property>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="${NS_CUSTOM}" xmlns:vt="${NS_VT}">${body}</Properties>`;
}

/**
 * @param {Buffer} buffer
 * @param {{ core?: Record<string, string>, app?: Record<string, string | number | string[]>, custom?: Array<{ name: string, value: string, type?: string }> }} parts
 * @returns {Promise<Buffer>}
 */
async function withDocProps(buffer, { core, app, custom }) {
    const zip = await JSZip.loadAsync(buffer);
    /** @type {Array<[string, string, string, string]>} */
    const wanted = [];
    if (core) wanted.push(['docProps/core.xml', coreXml(core), 'application/vnd.openxmlformats-package.core-properties+xml', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties']);
    if (app) wanted.push(['docProps/app.xml', appXml(app), `${OXML}extended-properties+xml`, `${REL}extended-properties`]);
    if (custom) wanted.push(['docProps/custom.xml', customXml(custom), `${OXML}custom-properties+xml`, `${REL}custom-properties`]);
    let out = buffer;
    for (const [name, xml, type, relType] of wanted) {
        const exists = zip.file(name) !== null;
        out = await F.injectParts(out, { set: { [name]: xml }, overrides: exists ? {} : { [name]: type } });
        if (!exists) out = await F.addRelationshipXml(out, '_rels/.rels', `<Relationship Id="rIdMeta${name.length}" Type="${relType}" Target="${name}"/>`);
    }
    return out;
}

const PROPS = Object.freeze({
    core: { title: 'Quarterly plan', subject: 'Planning', creator: 'Ada Example', keywords: 'plan, budget', description: 'A <draft> & more', lastModifiedBy: 'Bob Sample', revision: '7', created: '2026-01-02T03:04:05Z', modified: '2026-02-03T04:05:06Z', lastPrinted: '2026-01-10T10:00:00Z', category: 'Finance', language: 'en-GB', contentStatus: 'Draft' },
    app: { Application: 'Example Office', AppVersion: '16.0300', Company: 'Example Holdings', Manager: 'Cy Tester', Template: 'C:\\Users\\ada\\Templates\\plan.dotx', TotalTime: 42, Pages: 3, Words: 120, Characters: 700, Paragraphs: 9, Lines: 20, HyperlinkBase: 'https://intranet.example.invalid/' },
    custom: [
        { name: 'Project', value: 'Alpha' },
        { name: 'Cost centre', value: '4200', type: 'i4' },
        { name: 'MSIP_Label_11111111-2222-3333-4444-555555555555_Enabled', value: 'true' },
        { name: 'MSIP_Label_11111111-2222-3333-4444-555555555555_Name', value: 'Confidential' },
        { name: 'MSIP_Label_11111111-2222-3333-4444-555555555555_SetDate', value: '2026-01-02T03:04:05Z' },
        { name: 'MSIP_Label_11111111-2222-3333-4444-555555555555_Method', value: 'Privileged' },
        { name: 'MSIP_Label_11111111-2222-3333-4444-555555555555_SiteId', value: '99999999-8888-7777-6666-555555555555' },
    ],
});

/** The values withDocProps writes for the people fixtures. */
const KNOWN_PROPS = PROPS;

/** @returns {Promise<Buffer>} */
async function docxWithPeople() {
    const d = require('docx');
    const date = '2026-01-01T00:00:00Z';
    const doc = new d.Document({
        features: { trackRevisions: true },
        comments: { children: [{ id: 0, author: 'Ada Example', initials: 'AE', date: new Date(date), children: [new d.Paragraph('Check this')] }, { id: 1, author: 'Bob Sample', initials: 'BS', date: new Date(date), children: [new d.Paragraph('Agreed')] }] },
        sections: [{
            children: [
                new d.Paragraph({ children: [new d.CommentRangeStart(0), new d.TextRun('Commented text'), new d.CommentRangeEnd(0), new d.TextRun({ children: [new d.CommentReference(0)] })] }),
                new d.Paragraph({ children: [new d.CommentRangeStart(1), new d.TextRun('Second'), new d.CommentRangeEnd(1), new d.TextRun({ children: [new d.CommentReference(1)] })] }),
                new d.Paragraph({ children: [new d.TextRun('Kept '), new d.InsertedTextRun({ text: 'added', id: 10, author: 'Bob Sample', date }), new d.DeletedTextRun({ text: 'removed', id: 11, author: 'Bob Sample', date }), new d.InsertedTextRun({ text: 'more', id: 12, author: 'Ada Example', date })] }),
            ],
        }],
    });
    const base = await withDocProps(await d.Packer.toBuffer(doc), PROPS);
    const people = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="Ada Example"><w15:presenceInfo w15:providerId="AD" w15:userId="S::ada@example.invalid::00000000-0000-0000-0000-000000000001"/></w15:person><w15:person w15:author="Bob Sample"><w15:presenceInfo w15:providerId="None" w15:userId="Bob Sample"/></w15:person></w15:people>';
    const withPart = await F.injectParts(base, { set: { 'word/people.xml': people }, overrides: { 'word/people.xml': `${OXML}wordprocessingml.people+xml` } });
    return F.addRelationshipXml(withPart, 'word/_rels/document.xml.rels', '<Relationship Id="rIdPeople1" Type="http://schemas.microsoft.com/office/2011/relationships/people" Target="people.xml"/>');
}

/**
 * @param {Buffer} buffer @param {string} part
 * @param {(xml: string) => string} change
 */
async function changePart(buffer, part, change) {
    const zip = await JSZip.loadAsync(buffer);
    const file = zip.file(part);
    if (!file) throw new Error(`changePart: no ${part}`);
    return F.injectParts(buffer, { set: { [part]: change(await file.async('string')) } });
}

/** @param {string} text @param {string} marker @param {string} insert */
function insertBefore(text, marker, insert) {
    const at = text.indexOf(marker);
    if (at < 0) throw new Error(`insertBefore: no ${marker}`);
    return text.slice(0, at) + insert + text.slice(at);
}

/** @returns {Promise<Buffer>} */
async function xlsxWithPeople() {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    let out = await withDocProps(await F.exceljsXlsx(), PROPS);
    const comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="${main}"><authors><author>Cy Tester</author><author>Di Sample</author></authors><commentList><comment ref="A2" authorId="0"><text><r><t>Checked</t></r></text></comment><comment ref="B2" authorId="1"><text><r><t>Fine</t></r></text></comment></commentList></comments>`;
    const persons = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="Cy Tester" id="{00000000-0000-0000-0000-000000000011}" userId="S::cy@example.invalid::00000000-0000-0000-0000-000000000011" providerId="AD"/></personList>';
    out = await F.injectParts(out, { set: { 'xl/comments1.xml': comments, 'xl/persons/person.xml': persons }, overrides: { 'xl/persons/person.xml': 'application/vnd.ms-excel.person+xml' } });
    out = await F.addRelationshipXml(out, 'xl/_rels/workbook.xml.rels', '<Relationship Id="rIdPerson1" Type="http://schemas.microsoft.com/office/2017/10/relationships/person" Target="persons/person.xml"/>');
    return changePart(out, 'xl/workbook.xml', (xml) => insertBefore(xml, '<workbookPr', '<fileSharing userName="Eli Sample"/>'));
}

/** @returns {Promise<Buffer>} */
async function pptxWithPeople() {
    const p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
    let out = await withDocProps(await F.pptxgenjsPptx(), { core: PROPS.core, app: { Application: 'Example Office', Company: 'Example Holdings', Slides: 2, HiddenSlides: 1 } });
    const legacy = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:cmAuthorLst xmlns:p="${p}"><p:cmAuthor id="0" name="Fay Example" initials="FE" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`;
    const modern = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p188:authorLst xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:author id="{00000000-0000-0000-0000-000000000021}" name="Gus Sample" initials="GS" userId="S::gus@example.invalid::00000000-0000-0000-0000-000000000021" providerId="AD"/></p188:authorLst>';
    out = await F.injectParts(out, {
        set: { 'ppt/commentAuthors.xml': legacy, 'ppt/authors.xml': modern },
        overrides: { 'ppt/commentAuthors.xml': `${OXML}presentationml.commentAuthors+xml`, 'ppt/authors.xml': 'application/vnd.ms-powerpoint.authors+xml' },
    });
    out = await F.addRelationshipXml(out, 'ppt/_rels/presentation.xml.rels', `<Relationship Id="rIdCa1" Type="${REL}commentAuthors" Target="commentAuthors.xml"/><Relationship Id="rIdAu1" Type="http://schemas.microsoft.com/office/2018/10/relationships/authors" Target="authors.xml"/>`);
    return changePart(out, 'ppt/slides/slide2.xml', (xml) => xml.replace('<p:sld ', '<p:sld show="0" '));
}

/** @returns {Promise<Buffer>} */
async function xlsxWithFlags() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Locked');
    ws.addRow(['a', 'b', 'c']);
    ws.addRow(['d', 'e', 'f']);
    ws.getRow(2).hidden = true;
    ws.getColumn(3).hidden = true;
    await ws.protect('secret', {});
    wb.addWorksheet('Open').getCell('A1').value = 'x';
    const veryHidden = wb.addWorksheet('Deep');
    veryHidden.state = 'veryHidden';
    const base = Buffer.from(await wb.xlsx.writeBuffer());
    return changePart(base, 'xl/workbook.xml', (xml) => insertBefore(xml, '<sheets>', '<workbookProtection lockStructure="1"/>'));
}

/** @param {Buffer} buffer @param {'xlsx' | 'docx' | 'pptx'} format */
async function withVbaSignature(buffer, format) {
    const folder = { xlsx: 'xl', docx: 'word', pptx: 'ppt' }[format];
    return F.injectParts(buffer, { set: { [`${folder}/vbaProjectSignature.bin`]: Buffer.from('signature') }, defaults: { bin: 'application/vnd.ms-office.vbaProject' } });
}

/** @param {Buffer} buffer */
async function withExternalWorkbookLink(buffer) {
    const link = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><externalBook xmlns:r="${REL.slice(0, -1)}" r:id="rId1"/></externalLink>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}externalLinkPath" Target="file:///\\\\fileserver.example.invalid\\share\\budget.xlsx" TargetMode="External"/></Relationships>`;
    const out = await F.injectParts(buffer, { set: { 'xl/externalLinks/externalLink1.xml': link, 'xl/externalLinks/_rels/externalLink1.xml.rels': rels }, overrides: { 'xl/externalLinks/externalLink1.xml': `${OXML}spreadsheetml.externalLink+xml` } });
    return F.addRelationshipXml(out, 'xl/_rels/workbook.xml.rels', `<Relationship Id="rIdExtLink1" Type="${REL}externalLink" Target="externalLinks/externalLink1.xml"/>`);
}

/** @param {Buffer} buffer @param {string} part @param {Buffer} bytes */
function withEmbedded(buffer, part, bytes) {
    return F.injectParts(buffer, { set: { [part]: bytes }, defaults: { bin: 'application/vnd.openxmlformats-officedocument.oleObject' } });
}

/** A picture added as a package part, with its default content type for the extension. @param {Buffer} buffer @param {string} part @param {Buffer} bytes @param {string} ext @param {string} type */
function withMedia(buffer, part, bytes, ext, type) {
    return F.injectParts(buffer, { set: { [part]: bytes }, defaults: { [ext]: type } });
}

module.exports = {
    KNOWN_PROPS,
    withDocProps,
    docxWithPeople,
    xlsxWithPeople,
    pptxWithPeople,
    xlsxWithFlags,
    withVbaSignature,
    withExternalWorkbookLink,
    withEmbedded,
    withMedia,
    changePart,
};
