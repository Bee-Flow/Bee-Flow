// @typecheck strict
'use strict';

const content = require('./documentCrypto');

const { resealRows } = require('./resealRows');

// Called while the owner's resource is locked, before access is published.
/**
 * @param {import('./documentCrypto').QueryClient} client
 * @param {string} type
 * @param {import('./documentCrypto').StoredRow} storedRow
 * @param {string} audience
 * @param {{ created: string[], replaced: string[] }} [files]
 */
async function transition(client, type, storedRow, audience, files = { created: /** @type {string[]} */ ([]), replaced: /** @type {string[]} */ ([]) }) {
    const row = await content.openRow(storedRow);
    const resource = content.resourceOf(row, type);
    const shared = audience !== 'private' || !!row.project_id;
    // The key of the audience it moves to: its owner's, its project's (private to the project) or its organisation's.
    const context = await content.writeContext({ ...resource, sharingAudience: audience }, shared);
    if (!context) return;
    /** @type {Record<string, boolean>} */
    const fields = type === 'document' ? content.DOCUMENT_FIELDS : content.NOTEBOOK_FIELDS;
    const sealed = await content.sealFields(row, resource, fields, context);
    const columns = Object.keys(fields);
    await client.query(`UPDATE ${type === 'document' ? 'studio_documents' : 'notebooks'} SET
        ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [row.id, ...columns.map((column) => fields[column] ? JSON.stringify(sealed[column]) : sealed[column])]);
    if (type === 'document') {
        await resealRows(client, { table: 'studio_document_versions', parentColumn: 'document_id', parentId: row.id, type: 'document-version',
            fields: { body_html: false, css: false, snapshot: true } }, resource, context);
        // Sealed and keyed again under the new key; their references stay (document/documentPictures.mts).
        await require('../document/documentPictures.mts').rekeyPictures(client, row.id, resource, context);
        if (row.doc_type === 'spreadsheet') await require('./sheetCrypto').transition(client, row, resource, context);
        // A library file: its row and its versions' facts; the bytes keep their own data key (document/libraryFileCrypto.mts).
        if (row.doc_type === 'file') await require('../document/libraryFileCrypto.mts').transition(client, row, resource, context);
    } else {
        await resealRows(client, { table: 'notebook_versions', parentColumn: 'notebook_id', parentId: row.id, type: 'notebook-version',
            fields: { content: false, content_md: false } }, resource, context);
        await resealRows(client, { table: 'notebook_sources', parentColumn: 'notebook_id', parentId: row.id, type: 'notebook-source',
            fields: { content_text: false, metadata: true } }, resource, context, files);
    }
}

module.exports = { transition };
