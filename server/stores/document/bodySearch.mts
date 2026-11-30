/**
 * Search inside the text of the documents a reader may open, for the one
 * search (GET /api/search, routes/globalSearch.mts).
 *
 * The same read rule as the document library (documentStore accessSql: own
 * documents, team templates and sections, and documents shared with the
 * reader), not archived. Sheets are left out: a cell grid has no running text.
 *
 * A body may be sealed (lib/documentCrypto). It is opened here, one document
 * at a time, in the request's encryption session; a body that will not open
 * is skipped, never a failure of the whole search. Plaintext bodies are
 * narrowed in SQL first; the SEARCH_WINDOW most recent candidates are read.
 * Only a short excerpt of the text leaves this module.
 *
 * Built by stores/documentStore.js (`makeBodySearch(deps)`), which re-exports
 * searchDocumentBodies.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { snippetAround } = nodeRequire('../../utils/searchSnippet.mts') as typeof import('../../utils/searchSnippet.mts');

/** Documents read per search, the most recently changed first. */
export const SEARCH_WINDOW = 100;

type Row = Record<string, unknown>;

export interface DocumentBodyHit {
    id: string;
    name: string;
    snippet: string;
    docType: string | null;
    projectId: string | null;
    updatedAt: unknown;
}

export interface BodySearchDeps {
    initDB: () => Promise<unknown>;
    /** A plain read (the body stays sealed): opening is per row, below. */
    getAll: (sql: string, params: unknown[]) => Promise<Row[]>;
    openRow: (row: Row) => Promise<Row>;
    /** The library's read condition over alias `d`, with the reader as `$2`. */
    accessSql: (alias: string) => string;
    sheetDocType: string;
}

/** The readable text of a stored body: tags out, the common entities back. */
export function bodyText(html: unknown): string {
    if (typeof html !== 'string') return '';
    let out = '';
    let inTag = false;
    for (const ch of html) {
        if (ch === '<') { inTag = true; out += ' '; continue; }
        if (ch === '>' && inTag) { inTag = false; continue; }
        if (!inTag) out += ch;
    }
    return out
        .split('&nbsp;').join(' ')
        .split('&lt;').join('<')
        .split('&gt;').join('>')
        .split('&quot;').join('"')
        .split('&#39;').join("'")
        .split('&amp;').join('&');
}

const likePattern = (needle: string): string => `%${needle.split('\\').join('\\\\').split('%').join('\\%').split('_').join('\\_')}%`;

export function makeBodySearch({ initDB, getAll, openRow, accessSql, sheetDocType }: BodySearchDeps) {
    async function searchDocumentBodies(userId: string, needle: string) {
        await initDB();
        const q = String(needle || '').trim().toLowerCase();
        if (!q) return { hits: [] as DocumentBodyHit[], scanned: 0, truncated: false };
        // $1 the pattern, $2 the reader (accessSql reads it there), $3 sheets, $4 the window.
        const rows = await getAll(
            `SELECT d.id, d.name, d.doc_type, d.body_html, d.project_id, d.updated_at
               FROM studio_documents d
              WHERE ${accessSql('d')} AND d.archived = false AND d.doc_type <> $3
                AND (d.body_html ILIKE $1 ESCAPE '\\' OR LEFT(COALESCE(d.body_html, ''), 1) = '{')
              ORDER BY d.updated_at DESC LIMIT $4`,
            [likePattern(q), userId, sheetDocType, SEARCH_WINDOW + 1],
        );
        const truncated = rows.length > SEARCH_WINDOW;
        const window = rows.slice(0, SEARCH_WINDOW);
        const hits: DocumentBodyHit[] = [];
        for (const raw of window) {
            let row: Row;
            try {
                row = await openRow(raw);
            } catch {
                continue;
            }
            const snippet = snippetAround(bodyText(row.body_html), q);
            if (!snippet) continue;
            hits.push({
                id: String(row.id), name: typeof row.name === 'string' ? row.name : '', snippet,
                docType: typeof row.doc_type === 'string' ? row.doc_type : null,
                projectId: row.project_id ? String(row.project_id) : null,
                updatedAt: row.updated_at ?? null,
            });
        }
        return { hits, scanned: window.length, truncated };
    }
    return { searchDocumentBodies };
}
