/**
 * The library list's part of files (documentStore.listDocumentsPage): what a file row shows, a name search that
 * reaches sealed names, and the type chips by family.
 *
 *   - A row of the list carries `copyOf` (a document made beside a file: ./libraryFiles.mts FILES_DDL), and a file row
 *     its title in `name` and `file: { format, family, version, size, origin }`. A title that cannot be opened here (zero-
 *     knowledge, the person's key not loaded) gives `name: ''` and `file.locked: true`, never a failed list.
 *   - A file kept in clear is found by the list's own name search (its title is in the name column). A sealed one has
 *     no name there: `sealedTitleMatches` opens the names of the reader's newest DOCUMENTS_FILE_SEARCH_WINDOW files
 *     and answers the ids whose name holds the phrase (case-insensitive).
 *   - Sorted by name, a sealed file sorts by its own name: `sealedNamePage` opens the names of the list's newest
 *     DOCUMENTS_FILE_SEARCH_WINDOW sealed files and pages over them merged with the names kept in clear.
 *   - `familyClause` is the SQL of one chip: files of that family and the Bee Flow kinds that download as it.
 */
import { createRequire } from 'node:module';
import { DOC_TYPES_OF_FAMILY, FILE_FAMILIES, familyOfFormat, formatsOfFamily, type FileFamily } from './libraryFileFormats.mts';
import { libraryFileLimits } from './libraryFileLimits.mts';
import type { LibraryFileDeps, Row } from './libraryFiles.mts';

const nodeRequire = createRequire(import.meta.url);
const documentCrypto = (): { openRow(row: Row): Promise<Row> } => nodeRequire('../lib/documentCrypto.js') as { openRow(row: Row): Promise<Row> };

export interface ListedRow { id: string; docType: string; name: string; [key: string]: unknown }

/** `copy_of` of a chat's own working copy of an upload (an analysis copy). */
export const CHAT_COPY = 'conversation';

/** A sealed title opened, or null when this request cannot open it. */
async function openTitle(row: Row): Promise<string | null> {
    try {
        const opened = await documentCrypto().openRow({ id: row.id, title: row.title });
        return typeof opened.title === 'string' ? opened.title : null;
    } catch {
        return null;
    }
}

/** A file's sealed origin opened ({ kind, conversationTitle?, … }), or null when absent or not openable here. */
async function openOrigin(row: Row): Promise<Record<string, unknown> | null> {
    try {
        const opened = await documentCrypto().openRow({ id: row.id, origin: row.origin });
        const value: unknown = typeof opened.origin === 'string' ? JSON.parse(opened.origin) : opened.origin;
        return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

export const isFamily = (value: unknown): value is FileFamily => typeof value === 'string' && (FILE_FAMILIES as readonly string[]).includes(value);

/** The SQL of a family chip over alias `d`, its values bound with `bind`. */
export function familyClause(family: FileFamily, bind: (value: unknown) => string): string {
    const types = DOC_TYPES_OF_FAMILY[family];
    const files = `(d.doc_type = 'file' AND d.id IN (SELECT document_id FROM studio_document_files WHERE format = ANY(${bind(formatsOfFamily(family))}::text[])))`;
    return types.length ? `(d.doc_type = ANY(${bind([...types])}::text[]) OR ${files})` : files;
}

/** A row of the name sort: its id and its name in lower case. */
interface Named { id: string; lower: string }
/** The query of a list: its SQL with the reader as $2 and $1 free, and its parameters from $2 on. */
interface ListQuery { from: string; params: readonly unknown[] }
type NamePageQuery = ListQuery & { limit: number; offset: number };
type Raw = (sql: string, first: unknown) => Promise<Row[]>;

const SEALED_ROW = `(COALESCE(u.doc_type, '') = 'file' AND COALESCE(u.name, '') = '')`;
const newestSealed = (from: string): string => `SELECT u.id FROM (${from}) u WHERE ${SEALED_ROW} ORDER BY u.updated_at DESC, u.id`;
const sortsBefore = (a: Named, b: Named): boolean => (a.lower.localeCompare(b.lower) || (a.id < b.id ? -1 : 1)) < 0;

/** The opened names of these sealed files, sorted; the ids whose name would not open, in the order given. */
async function openNames(deps: LibraryFileDeps, ids: readonly string[]): Promise<{ named: Named[]; unnamed: string[] }> {
    const files = await deps.rawGetAll('SELECT f.id, f.document_id, f.title FROM studio_document_files f WHERE f.document_id = ANY($1::text[])', [ids]);
    const titles = new Map<string, string | null>();
    for (const file of files) titles.set(String(file.document_id), await openTitle(file));
    const named: Named[] = [];
    const unnamed: string[] = [];
    for (const id of ids) {
        const title = titles.get(id);
        if (title) named.push({ id, lower: title.toLowerCase() }); else unnamed.push(id);
    }
    return { named: named.sort((a, b) => (sortsBefore(a, b) ? -1 : 1)), unnamed };
}

/** The clear rows in their SQL order, each named sealed row put in before the first clear row it sorts before. */
function mergeNames(clear: readonly Named[], named: readonly Named[]): string[] {
    const merged: string[] = [];
    let c = 0;
    for (const row of named) {
        for (; c < clear.length && !sortsBefore(row, clear[c] as Named); c += 1) merged.push((clear[c] as Named).id);
        merged.push(row.id);
    }
    return merged.concat(clear.slice(c).map((r) => r.id));
}

/**
 * The part of a page after every named row, [from, to) of: the opened names that would not open, then the sealed
 * files past the window (newest first).
 */
async function unnamedPart(raw: Raw, from: string, tail: { from: number; to: number; unnamed: string[]; window: number; cut: boolean }): Promise<string[]> {
    const ids = tail.to > 0 ? tail.unnamed.slice(tail.from, tail.to) : [];
    const pastFrom = Math.max(tail.from, tail.unnamed.length);
    if (!tail.cut || tail.to <= pastFrom) return ids;
    const skip = tail.window + pastFrom - tail.unnamed.length;
    const past = await raw(`${newestSealed(from)} LIMIT $1::int OFFSET ${skip}`, tail.to - pastFrom);
    return ids.concat(past.map((r) => String(r.id)));
}

/**
 * One page of the list sorted by name when sealed files are in it, or null when none is (the list sorts in SQL).
 * A sealed file has no name in the database, so its name is opened here and never stored in any form: the newest
 * DOCUMENTS_FILE_SEARCH_WINDOW sealed files of the list are opened and merged by name with the rows kept in clear
 * (read in SQL order, as far as this page reaches); every sealed file whose name was not opened (past the window, or
 * not openable now) follows after all named rows, newest first. `cut`: the window left names unopened.
 */
async function sealedNamePage(deps: LibraryFileDeps, list: NamePageQuery): Promise<{ rows: Row[]; total: number; cut: boolean } | null> {
    const { from, params, limit, offset } = list;
    const raw: Raw = (sql, first) => deps.rawGetAll(sql, [first, ...params]);
    const [count] = await raw(`SELECT COUNT(*)::int AS n, (COUNT(*) FILTER (WHERE ${SEALED_ROW}))::int AS sealed FROM (${from}) u WHERE $1::int IS NULL`, null);
    const total = Number(count?.n) || 0;
    const sealedTotal = Number(count?.sealed) || 0;
    if (!sealedTotal) return null;
    const window = Math.max(0, Math.floor(libraryFileLimits().searchWindow));
    // One more than the window: when it comes back, older names were left unopened.
    const newest = (await raw(`${newestSealed(from)} LIMIT $1::int`, window > 0 ? window + 1 : null)).map((r) => String(r.id));
    const cut = window > 0 && newest.length > window;
    const { named, unnamed } = await openNames(deps, cut ? newest.slice(0, window) : newest);
    const end = offset + limit;
    const clear = await raw(`SELECT u.id, u.name FROM (${from}) u WHERE NOT ${SEALED_ROW} ORDER BY LOWER(u.name) ASC, u.id LIMIT $1::int`, end);
    const namedTotal = total - sealedTotal + named.length;
    const ids = mergeNames(clear.map((r) => ({ id: String(r.id), lower: String(r.name ?? '').toLowerCase() })), named).slice(offset, Math.min(end, namedTotal))
        .concat(await unnamedPart(raw, from, { from: Math.max(0, offset - namedTotal), to: end - namedTotal, unnamed, window, cut }));
    if (!ids.length) return { rows: [], total, cut };
    const rows = await deps.getAll(`SELECT u.* FROM (${from}) u WHERE u.id = ANY($1::text[])`, [ids, ...params]);
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    return { rows: ids.map((id) => byId.get(id)).filter((r): r is Row => !!r), total, cut };
}

export function makeFileList(deps: LibraryFileDeps) {
    /** The file facts and copy marks of a page of list rows, read in two queries. */
    async function decorateList<T extends ListedRow>(rows: T[]): Promise<T[]> {
        const ids = rows.filter((r) => r.docType !== 'notebook').map((r) => r.id);
        if (!ids.length) return rows;
        const marks = await deps.rawGetAll('SELECT id, copy_of FROM studio_documents WHERE id = ANY($1::text[]) AND copy_of IS NOT NULL', [ids]);
        const copyOf = new Map(marks.map((m) => [String(m.id), String(m.copy_of)]));
        const fileIds = rows.filter((r) => r.docType === 'file').map((r) => r.id);
        const files = fileIds.length ? await deps.rawGetAll(`SELECT f.id, f.document_id, f.title, f.origin, f.format, f.current_version,
                (SELECT v.size FROM studio_document_file_versions v WHERE v.document_id = f.document_id AND v.version = f.current_version) AS size
            FROM studio_document_files f WHERE f.document_id = ANY($1::text[])`, [fileIds]) : [];
        const byDoc = new Map(files.map((f) => [String(f.document_id), f]));
        const out: T[] = [];
        for (const row of rows) {
            const file = byDoc.get(row.id);
            const copy = copyOf.has(row.id) ? { copyOf: copyOf.get(row.id) } : {};
            if (!file) { out.push({ ...row, ...copy }); continue; }
            const title = await openTitle(file);
            const format = String(file.format);
            const origin = title === null ? null : await openOrigin(file);
            const facts = {
                format, family: familyOfFormat(format), version: Number(file.current_version) || 1, size: Number(file.size) || 0,
                ...(origin ? { origin } : {}), ...(title === null ? { locked: true } : {}),
            };
            out.push({ ...row, ...copy, name: title ?? '', file: facts });
        }
        return out;
    }

    /**
     * The ids of the reader's sealed files whose name holds `phrase`: the newest DOCUMENTS_FILE_SEARCH_WINDOW of them
     * the reader may read (archived ones in the archive view only), each name opened on its own. `cut`: the reader
     * has older sealed files whose names were not opened, so a search that finds nothing has not looked everywhere.
     */
    async function sealedTitleMatches(userId: string, phrase: string, { archived = false }: { archived?: boolean } = {}): Promise<{ ids: string[]; cut: boolean }> {
        const wanted = phrase.trim().toLowerCase();
        if (!wanted) return { ids: [], cut: false };
        const { searchWindow } = libraryFileLimits();
        const window = searchWindow > 0 ? Math.floor(searchWindow) : 0;
        // One more than the window: when it comes back, older names were left unopened.
        const limit = window > 0 ? `LIMIT ${window + 1}` : '';
        // $1 is not used by the read rule; typed so the statement keeps the rule's parameter numbers.
        const rows = await deps.rawGetAll(`SELECT f.id, f.document_id, f.title FROM studio_document_files f JOIN studio_documents d ON d.id = f.document_id
            WHERE $1::text IS NULL AND ${deps.accessSql('d')} AND d.archived = $3 AND d.doc_type = 'file' AND left(f.title, 1) = '{'
            ORDER BY d.updated_at DESC ${limit}`, [null, userId, archived]);
        const cut = window > 0 && rows.length > window;
        const ids: string[] = [];
        for (const row of cut ? rows.slice(0, window) : rows) {
            const title = await openTitle(row);
            if (title && title.toLowerCase().includes(wanted)) ids.push(String(row.document_id));
        }
        return { ids, cut };
    }

    const BLANK = 'blank:';

    /** Mark the owner's document as made beside a file (FILES_DDL `copy_of`); `hidden` keeps it out of the list. */
    async function markCopy(documentId: string, ownerId: string, copyOf: string, { hidden = false }: { hidden?: boolean } = {}): Promise<void> {
        await deps.rawGetAll('UPDATE studio_documents SET copy_of = $3, hidden_from_list = $4 WHERE id = $1 AND user_id = $2 RETURNING id', [documentId, ownerId, copyOf, hidden]);
    }

    /**
     * Whether the owner's document is a chat's own working copy kept out of the list: the analysis copy of a workbook
     * they uploaded (routes/ai/directChat/spreadsheetImportIntake.js marks it `copy_of = 'conversation'`, hidden).
     */
    async function isHiddenChatCopy(documentId: string, ownerId: string): Promise<boolean> {
        const rows = await deps.rawGetAll('SELECT id FROM studio_documents WHERE id = $1 AND user_id = $2 AND copy_of = $3 AND hidden_from_list = true', [documentId, ownerId, CHAT_COPY]);
        return rows.length > 0;
    }

    /**
     * A new, empty file made with its chat ("New" → Word, Excel, PowerPoint): in the list at once, as the chat says it
     * is, with `copy_of = 'blank:<conversation>'` naming the chat it was made with until its first change or a new name
     * (libraryFileWrites finishWrite clears it). While it holds that mark, leaving the chat without a word removes it.
     */
    async function holdBlank(documentId: string, ownerId: string, conversationId: string): Promise<void> {
        await markCopy(documentId, ownerId, `${BLANK}${conversationId}`);
    }

    /**
     * The person did something with their new, empty file (opened it in another chat, moved it, shared it): it is theirs
     * from now on, and leaving its first chat no longer removes it. A change or a new name does the same
     * (libraryFileWrites finishWrite).
     */
    async function keepBlank(documentId: string, ownerId: string): Promise<void> {
        await deps.rawGetAll(`UPDATE studio_documents SET copy_of = NULL WHERE id = $1 AND user_id = $2 AND copy_of LIKE '${BLANK}%' RETURNING id`, [documentId, ownerId]);
    }

    /** The owner's empty files nobody changed whose chat has no message of theirs: left, so they go. */
    async function untouchedBlanks(ownerId: string): Promise<Array<{ documentId: string; conversationId: string }>> {
        const rows = await deps.rawGetAll(`SELECT d.id, d.copy_of FROM studio_documents d
            WHERE d.user_id = $1 AND d.doc_type = 'file' AND d.copy_of LIKE '${BLANK}%'
              AND NOT EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversation_id = substr(d.copy_of, ${BLANK.length + 1}) AND m.role = 'user')
            ORDER BY d.created_at`, [ownerId]);
        return rows.map((r) => ({ documentId: String(r.id), conversationId: String(r.copy_of).slice(BLANK.length) }));
    }

    /** Archive the owner's empty file nobody changed (its delete for good follows); false for anything else. */
    async function archiveBlank(documentId: string, ownerId: string): Promise<boolean> {
        const done = await deps.rawGetAll(`UPDATE studio_documents SET archived = true
            WHERE id = $1 AND user_id = $2 AND doc_type = 'file' AND copy_of LIKE '${BLANK}%' RETURNING id`, [documentId, ownerId]);
        return done.length > 0;
    }

    return {
        decorateList, sealedTitleMatches, sealedNamePage: (list: NamePageQuery) => sealedNamePage(deps, list),
        markCopy, isHiddenChatCopy, holdBlank, keepBlank, untouchedBlanks, archiveBlank,
    };
}
