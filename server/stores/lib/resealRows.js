// @typecheck strict
'use strict';

/**
 * The child rows of a sealed resource sealed again under a new key, in the caller's transaction: a document's
 * revisions, a notebook's versions and sources (./documentSharingCrypto.js), a library file's row and versions
 * (../document/libraryFileCrypto.mts). Each row is its own resource, by its id.
 */

const content = require('./documentCrypto');

/**
 * @param {import('./documentCrypto').QueryClient} client
 * @param {{ table: string, parentColumn: string, parentId: string, type: string, fields: Record<string, boolean> }} target
 *   the child table, the column naming the parent and its id, the resource type and the sealed fields of each row
 * @param {import('./documentCrypto').DocumentResource} resource
 * @param {import('./documentCrypto').CryptoContext | null} context
 * @param {{ created: string[], replaced: string[] }} [files]
 */
async function resealRows(client, target, resource, context, files) {
    const { table, parentColumn, parentId, type, fields } = target;
    const { rows } = await client.query(`SELECT * FROM ${table} WHERE ${parentColumn} = $1 FOR UPDATE`, [parentId]);
    for (const stored of rows) {
        const row = await content.openRow(stored);
        const sealed = await content.sealFields(row, { ...resource, type, id: row.id }, fields, context);
        const columns = Object.keys(fields);
        await client.query(`UPDATE ${table} SET ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')} WHERE id = $1`,
            [row.id, ...columns.map((column) => fields[column] ? JSON.stringify(sealed[column]) : sealed[column])]);
        if (type === 'notebook-source') await require('./notebookFileCrypto').transition(client, row, resource, context, files);
    }
}

module.exports = { resealRows };
