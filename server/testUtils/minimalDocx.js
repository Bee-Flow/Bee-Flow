// @typecheck strict
/**
 * A minimal .docx whose body is one paragraph per line, each line one run: the template the Word-template tests fill.
 */
'use strict';

const JSZip = require('jszip');

/**
 * @param {string[]} lines
 * @returns {Promise<Buffer>}
 */
async function minimalDocx(lines) {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    const body = lines.map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`).join('');
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
}

/**
 * The visible text of a .docx's main part.
 * @param {Buffer} buffer
 */
async function docxText(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const part = zip.file('word/document.xml');
    if (!part) throw new Error('word/document.xml is missing');
    const xml = await part.async('string');
    return { xml, text: xml.replace(/<[^>]+>/g, '') };
}

module.exports = { minimalDocx, docxText };
