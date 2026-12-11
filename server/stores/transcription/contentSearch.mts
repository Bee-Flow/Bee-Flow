/**
 * Search inside meeting notes: the title, the notes (summary) and the
 * transcript, for the one search (GET /api/search, routes/globalSearch.mts).
 *
 * The same read rule as the meeting list (reads.js getTranscriptions: own
 * notes, legacy shares, published to the reader's organisation or groups, and
 * every note for a platform administrator), through acl.js readAclClauses.
 *
 * Under encryption the summary and transcript are envelopes, which no SQL can
 * look into. So a note whose content is encrypted is always a candidate, is
 * opened here in the process and checked; a plaintext note is a candidate
 * only when SQL already found the term in it. The candidates are the
 * SEARCH_WINDOW most recent ones; `truncated` says when there were more.
 * Only a short excerpt leaves this module, never the transcript.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { snippetAround } = nodeRequire('../../utils/searchSnippet.mts') as typeof import('../../utils/searchSnippet.mts');

/** Notes read per search, the most recent first. */
export const SEARCH_WINDOW = 100;

type Row = Record<string, unknown>;

export interface MeetingSearchHit {
    id: string;
    title: string;
    /** Excerpt around the term; null when the title matched. */
    snippet: string | null;
    /** Where the term was found: title, notes or transcript. */
    matchIn: 'title' | 'notes' | 'transcript';
    projectId: string | null;
    createdAt: unknown;
    updatedAt: unknown;
}

export interface MeetingSearchScope {
    orgIds?: string[] | null;
    userGroupIds?: string[];
    isSuperAdmin?: boolean;
}

interface CryptoDeps {
    resolveForRows: (rows: Row[]) => Promise<unknown>;
    ctxForRow: (byOrg: unknown, row: Row) => unknown;
    decryptRow: (row: Row, ctx: unknown) => Row;
    decryptListColumns: (row: Row, ctx: unknown) => Row;
}

export interface ContentSearchDeps {
    initDB: () => Promise<unknown>;
    getAll: (sql: string, params: unknown[]) => Promise<Row[]>;
    readAclClauses: (userId: string, ctx: { orgIds?: string[]; userGroupIds?: string[] }, startIdx: number) => { clauses: string[]; params: unknown[] };
    transcriptCrypto: CryptoDeps;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** LIKE pattern for a plain substring: %, _ and \ match themselves. */
const likePattern = (needle: string): string => `%${needle.split('\\').join('\\\\').split('%').join('\\%').split('_').join('\\_')}%`;

/** Where in one opened note the term is, and the excerpt to show. */
export function matchNote(row: Row, needle: string): Pick<MeetingSearchHit, 'snippet' | 'matchIn'> | null {
    const q = needle.toLowerCase();
    if (text(row.title).toLowerCase().includes(q) || text(row.file_name).toLowerCase().includes(q)) return { snippet: null, matchIn: 'title' };
    const notes = snippetAround(row.summary, q);
    if (notes) return { snippet: notes, matchIn: 'notes' };
    const spoken = snippetAround(row.full_text, q);
    if (spoken) return { snippet: spoken, matchIn: 'transcript' };
    return null;
}

export function createContentSearch({ initDB, getAll, readAclClauses, transcriptCrypto }: ContentSearchDeps) {
    /**
     * The notes this reader may open that hold `needle`, most recent first.
     * → { hits, scanned, truncated }
     */
    async function searchTranscriptions(userId: string, needle: string, scope: MeetingSearchScope = {}) {
        await initDB();
        const q = String(needle || '').trim();
        if (!q) return { hits: [] as MeetingSearchHit[], scanned: 0, truncated: false };
        const params: unknown[] = [likePattern(q)];
        const where: string[] = [];
        if (!scope.isSuperAdmin) {
            const acl = readAclClauses(userId, { orgIds: scope.orgIds || [], userGroupIds: scope.userGroupIds || [] }, params.length);
            params.push(...acl.params);
            where.push(`(${acl.clauses.join(' OR ')})`);
        }
        // A plaintext note only when the term is in it; an encrypted one ('{"…' envelope) always.
        where.push(`(title ILIKE $1 ESCAPE '\\' OR file_name ILIKE $1 ESCAPE '\\'
            OR COALESCE(summary, '') ILIKE $1 ESCAPE '\\' OR COALESCE(full_text, '') ILIKE $1 ESCAPE '\\'
            OR LEFT(COALESCE(summary, ''), 1) = '{' OR LEFT(COALESCE(full_text, ''), 1) = '{' OR LEFT(title, 1) = '{')`);
        params.push(SEARCH_WINDOW + 1);
        const rows = await getAll(
            `SELECT id, user_id, organization_id, title, file_name, summary, full_text, project_id, created_at, updated_at
               FROM transcriptions
              WHERE ${where.join(' AND ')}
              ORDER BY created_at DESC LIMIT $${params.length}`,
            params,
        );
        const truncated = rows.length > SEARCH_WINDOW;
        const window = rows.slice(0, SEARCH_WINDOW);
        const byOrg = await transcriptCrypto.resolveForRows(window);
        const hits: MeetingSearchHit[] = [];
        for (const raw of window) {
            let row: Row;
            try {
                row = transcriptCrypto.decryptRow(raw, transcriptCrypto.ctxForRow(byOrg, raw));
            } catch {
                // A note whose content will not open is searched by its title only (opened if it can be).
                row = { ...transcriptCrypto.decryptListColumns(raw, transcriptCrypto.ctxForRow(byOrg, raw)), summary: null, full_text: null };
            }
            const found = matchNote(row, q);
            if (!found) continue;
            hits.push({
                id: String(row.id), title: text(row.title), ...found,
                projectId: row.project_id ? String(row.project_id) : null,
                createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null,
            });
        }
        return { hits, scanned: window.length, truncated };
    }
    return { searchTranscriptions };
}
