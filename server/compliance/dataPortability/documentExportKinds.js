// @typecheck strict
/**
 * The export kinds of Documents, in the Data Act export registry (./exportRegistry.js, which lists them in its
 * table): designed documents and pages (a render, not a portable export), files in Documents (the very file, per
 * version), and suggestions on documents (no export of their own).
 */

'use strict';

/** @type {ReadonlyArray<import('./exportRegistry').ExportKind>} */
const DOCUMENT_EXPORT_KINDS = Object.freeze([
    {
        // Studio documents: a PDF render per document (its pictures inside), which is
        // not a portable export — declared so the probe keeps it honest.
        kind: 'studio_documents', labelKey: 'compliance.pf_kind_studio_documents',
        route: null, formats: [], scope: 'per-item',
        renderOnly: { method: 'GET', path: '/api/studio-documents/:id/pdf', formats: ['pdf'] },
        mount: { prefix: '/api/studio-documents', module: 'routes/studioDocuments' },
        heldCountSql: `SELECT COUNT(*)::int AS c FROM studio_documents sd JOIN users u ON u.id = sd.user_id WHERE u."organizationId" = $1`, heldScope: 'org', gapKey: 'compliance.pf_gap_studio_documents',
    },
    {
        // Files in Documents (stores/document/libraryFiles.mts): each version is downloaded as the very file it is
        // (a Word or Excel file, a PDF, a picture), opened from its encryption for whoever may read it.
        kind: 'library_files', labelKey: 'compliance.pf_kind_library_files',
        route: { method: 'GET', path: '/api/studio-documents/:id/file/download' }, formats: ['docx', 'xlsx', 'pdf'], scope: 'per-item',
        mount: { prefix: '/api/studio-documents', module: 'routes/studioDocuments' },
        heldCountSql: `SELECT COUNT(*)::int AS c FROM studio_documents sd JOIN users u ON u.id = sd.user_id WHERE u."organizationId" = $1 AND sd.doc_type = 'file'`,
        heldScope: 'org', gapKey: null,
    },
    {
        // AI / user suggestions on documents (stores/documentSuggestionStore.js).
        // Sealed with the document's key; they are proposals on text that the
        // document export already carries, so no export of their own.
        kind: 'document_suggestions', labelKey: 'compliance.pf_kind_document_suggestions',
        route: null, formats: [], scope: 'bulk', mount: null,
        heldCountSql: `SELECT COUNT(*)::int AS c FROM document_suggestions s WHERE COALESCE(NULLIF(s.organization_id, ''), 'default') = $1`,
        heldScope: 'org', gapKey: 'compliance.pf_gap_document_suggestions',
    },
]);

module.exports = { DOCUMENT_EXPORT_KINDS };
