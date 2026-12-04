/**
 * What the Documents library asks of a document besides its content: the
 * categories in use, a folder's name, a new document nobody has typed in yet,
 * and deleting an archived document for good.
 *
 * Built by stores/documentStore.js (`makeLibraryExtras(deps)`), which
 * re-exports these over its own database wrappers and access rule.
 */

type Row = Record<string, unknown>;

export interface LibraryExtrasDeps {
    initDB: () => Promise<unknown>;
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | null | undefined>;
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null | undefined>;
    /** The rows a reader may see: `$2` is the reader (documentStore.accessSql). */
    accessSql: () => string;
    /** The notebook tables exist (stores/notebookLibrary.ready). */
    notebooksReady: () => Promise<unknown>;
}

export interface UntouchedQuery { userId: string; name: string; docType: string; folderId?: string | null; projectId?: string | null }

/** The owner's own row (`$2`), as documentStore.accessSql reads ownership: in the organisation they are in now. */
const ownSql = (p = '') => `${p}user_id = $2 AND (${p}organization_id IS NULL OR ${p}organization_id = (SELECT "organizationId" FROM users WHERE id = $2))`;
const OWN = ownSql();
const CATEGORY_LIMIT = 500;
const UNTOUCHED_CANDIDATES = 5;

export function makeLibraryExtras(deps: LibraryExtrasDeps) {
    const { initDB, run, getAll, getOne, accessSql, notebooksReady } = deps;

    /** Every category in use on the documents this reader sees (archived ones, or the rest), not only on one page of them. */
    async function listCategories(userId: string, { archived = false, notebooks = false }: { archived?: boolean; notebooks?: boolean } = {}): Promise<string[]> {
        await initDB();
        if (notebooks) await notebooksReady();
        const rows = await getAll(
            `SELECT DISTINCT c.name FROM (
                SELECT d.categories FROM studio_documents d WHERE ${accessSql()} AND d.archived = $1::boolean
                ${notebooks ? 'UNION ALL SELECT n.categories FROM notebooks n WHERE n.user_id = $2 AND n.archived = $1::boolean' : ''}
             ) x, jsonb_array_elements_text(COALESCE(x.categories, '[]'::jsonb)) AS c(name)
             ORDER BY c.name LIMIT ${CATEGORY_LIMIT}`, [archived, userId]);
        return rows.map((r) => String(r.name));
    }

    /** Give a library folder another name; null when it is not this person's. */
    async function renameFolder(userId: string, folderId: string, name: string): Promise<{ id: string; name: string; parentId: string | null } | null> {
        await initDB();
        const row = await getOne(
            'UPDATE studio_document_folders SET name = $3 WHERE id = $1 AND user_id = $2 RETURNING id, name, parent_id', [folderId, userId, name.trim().slice(0, 200)]);
        return row ? { id: String(row.id), name: String(row.name), parentId: row.parent_id ? String(row.parent_id) : null } : null;
    }

    /**
     * The newest documents this person started under this name, in this place, and never touched: one revision, not
     * changed since it was made, shared with nobody, without categories. Ids only; what is in a sheet's cells is the
     * caller's question.
     */
    async function untouchedIds({ userId, name, docType, folderId = null, projectId = null }: UntouchedQuery): Promise<string[]> {
        await initDB();
        const rows = await getAll(
            `SELECT d.id FROM studio_documents d
              WHERE d.name = $1 AND ${ownSql('d.')}
                AND d.doc_type = $3 AND d.kind = 'document' AND d.archived = false
                AND COALESCE(d.folder_id, '') = $4 AND COALESCE(d.project_id, '') = $5
                AND COALESCE(d.sharing_audience, 'private') = 'private' AND d.categories = '[]'::jsonb
                AND d.updated_at = d.created_at
                AND (SELECT COUNT(*) FROM studio_document_versions v WHERE v.document_id = d.id) = 1
              ORDER BY d.created_at DESC LIMIT ${UNTOUCHED_CANDIDATES}`,
            [name, userId, docType, folderId || '', projectId || '']);
        return rows.map((r) => String(r.id));
    }

    /** Where an owner's document stands: null when it is not theirs, else whether it is archived and the tables its cells are in. */
    async function ownDocumentState(documentId: string, userId: string): Promise<{ archived: boolean; sheetTables: string[]; docType: string } | null> {
        await initDB();
        const row = await getOne(`SELECT id, archived, doc_type FROM studio_documents WHERE id = $1 AND ${OWN}`, [documentId, userId]);
        if (!row) return null;
        const tables = await getAll('SELECT datatable_id FROM studio_sheet_documents WHERE document_id = $1', [documentId]);
        return { archived: row.archived === true, sheetTables: tables.map((t) => String(t.datatable_id)), docType: String(row.doc_type) };
    }

    /** Delete the owner's ARCHIVED document with its versions (both checked in the statement itself). */
    async function removeArchivedDocument(documentId: string, userId: string): Promise<boolean> {
        await initDB();
        const result = await run(`DELETE FROM studio_documents WHERE id = $1 AND archived = true AND ${OWN}`, [documentId, userId]);
        return (result?.rowCount || 0) > 0;
    }

    return { listCategories, renameFolder, untouchedIds, ownDocumentState, removeArchivedDocument };
}
