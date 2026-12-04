/**
 * The page, sheet and deck copies a chat build left in Documents beside its file (create_word_document,
 * create_spreadsheet, create_presentation made one per build), and the sheet an uploaded workbook was imported as,
 * linked to the conversation that made them, so the library list can fold them under the file
 * (`studio_documents.copy_of = 'conversation:<id>'`, ./libraryFiles.mts). Nothing is deleted and nothing is hidden:
 * the rows stay as they are, with a link (an imported sheet opened beside its chat to be worked in, so it may hold
 * the person's own changes).
 *
 * Only what can be proven is linked: a file card stored in a conversation names the copy (`documentId`) and the tool
 * that built it (`source`), or a stored upload of a workbook names the sheet it was imported as; the copy is owned by
 * the conversation's owner and has the kind that tool (or that import) makes. A
 * message whose stored data is sealed (an organisation with encryption) cannot be read here, so its copy stays
 * unlinked; no row is linked by a guess (a name, a date, a marker in its settings).
 *
 * Idempotent: a row already linked is never touched, so a second run links nothing. Run once per boot from
 * boot/startupOneShots.js, in batches.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface BackfillDb {
    getAll(sql: string, params?: unknown[]): Promise<Row[]>;
    run(sql: string, params?: unknown[]): Promise<{ rowCount?: number | null } | null | undefined>;
}

/** The chat tools that kept a copy beside their file, and the kind of copy each made. */
const COPY_KIND: Readonly<Record<string, string>> = Object.freeze({
    create_word_document: 'page', create_spreadsheet: 'spreadsheet', create_presentation: 'presentation',
});

const BATCH = 500;
const OWNER_SQL: Readonly<Record<string, string>> = Object.freeze({
    direct: 'SELECT user_id FROM direct_conversations WHERE id = $1',
    agent: 'SELECT user_id FROM agent_conversations WHERE id = $1',
});

/** A workbook's own endings: an upload with one of them was imported as a spreadsheet document. */
const WORKBOOK_ENDINGS = ['.xlsx', '.xlsm', '.xls', '.ods'];

const isWorkbookName = (name: unknown): boolean => typeof name === 'string' && WORKBOOK_ENDINGS.some((end) => name.toLowerCase().endsWith(end));

/** The sheets the stored uploads of workbooks name as their import: [documentId, 'spreadsheet']. */
function importsNamed(attachments: unknown): Array<[string, string]> {
    const list = Array.isArray(attachments) ? attachments as Array<Record<string, unknown>> : [];
    return list.filter((a) => isWorkbookName(a?.name) && typeof a.documentId === 'string' && a.documentId)
        .map((a) => [String(a.documentId), 'spreadsheet']);
}

/** The copies a stored message names: [documentId, kind], from cards of a copying tool and from uploaded workbooks. */
export function copiesNamedIn(metaJson: unknown): Array<[string, string]> {
    if (typeof metaJson !== 'string' || !metaJson.startsWith('{') || metaJson.includes('"_bfenc"')) return [];
    let meta: { files?: unknown; attachments?: unknown };
    try { meta = JSON.parse(metaJson) as { files?: unknown; attachments?: unknown }; } catch { return []; }
    const cards = Array.isArray(meta.files) ? meta.files as Array<Record<string, unknown>> : [];
    const out: Array<[string, string]> = [];
    for (const card of cards) {
        const kind = typeof card?.source === 'string' ? COPY_KIND[card.source] : undefined;
        if (kind && typeof card.documentId === 'string' && card.documentId) out.push([card.documentId, kind]);
    }
    return [...out, ...importsNamed(meta.attachments)];
}

async function present(db: BackfillDb, table: string): Promise<boolean> {
    const [row] = await db.getAll('SELECT to_regclass($1::text) IS NOT NULL AS present', [table]);
    return row?.present === true;
}

/** Link one batch of messages' copies; the last message id read, or null when there were none. */
async function linkBatch(db: BackfillDb, after: string, linked: { n: number }): Promise<string | null> {
    const rows = await db.getAll(`SELECT id, conversation_id, conversation_type, meta_json FROM conversation_messages
        WHERE id > $1 AND meta_json LIKE '%"documentId"%' AND meta_json NOT LIKE '%"_bfenc"%' ORDER BY id LIMIT ${BATCH}`, [after]);
    for (const row of rows) {
        const copies = copiesNamedIn(row.meta_json);
        const ownerSql = OWNER_SQL[String(row.conversation_type)];
        if (!copies.length || !ownerSql) continue;
        const [owner] = await db.getAll(ownerSql, [row.conversation_id]);
        if (!owner?.user_id) continue;
        for (const [documentId, kind] of copies) {
            const done = await db.run(`UPDATE studio_documents SET copy_of = $2 WHERE id = $1 AND copy_of IS NULL AND user_id = $3 AND doc_type = $4`,
                [documentId, `conversation:${String(row.conversation_id)}`, owner.user_id, kind]);
            linked.n += done?.rowCount ?? 0;
        }
    }
    return rows.length ? String(rows[rows.length - 1]?.id) : null;
}

export async function backfillChatCopyLinks(db: BackfillDb = nodeRequire('../../db.js') as BackfillDb): Promise<number> {
    if (!await present(db, 'conversation_messages') || !await present(db, 'studio_document_files')) return 0;
    const linked = { n: 0 };
    let after: string | null = '';
    while (after !== null) after = await linkBatch(db, after, linked);
    return linked.n;
}
