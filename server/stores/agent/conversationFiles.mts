/**
 * conversationFiles.mts: the objects in storage that a conversation's messages point at, and the queue that
 * deletes them once their conversation is gone.
 *
 *   conversation_files        one row per (conversation, storage key) that a stored message carries in one of
 *                             its file fields (FILE_FIELDS): an upload, its extracted text, a generated image, a
 *                             sound file, a built document. ./conversationMessages.js writes these rows with the
 *                             messages, in the same transaction, so every message write records its files.
 *   storage_object_deletions  the keys of conversations that were deleted, waiting for
 *                             jobs/conversationFileSweep.mts. A conversation delete fills it in the same
 *                             transaction that removes the conversation (./agentConversationsDelete.mts), so the
 *                             delete itself makes no call to storage, however many conversations it takes, and
 *                             no object loses its last record when the delete commits. The sweeper deletes an
 *                             object only when nothing else still refers to it, and retries a failed delete.
 *
 * Only keys under `users/<id>/<folder>/` in the folders a chat writes to (CHAT_FILE_FOLDERS) are recorded. A
 * delete queues only keys under the prefix of the conversation's owner or of a person who wrote in it, so a key
 * that a client puts in a message for somebody else's object is never queued.
 *
 * The same conversation_id WHERE clause the message deletes use applies here, unqualified: conversation_files
 * and image_assets both have a conversation_id column.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The folders under users/<id>/ that a chat writes to (stores/storageStore.js buildKey callers). */
export const CHAT_FILE_FOLDERS: ReadonlySet<string> = new Set([
    'uploads', 'extractions', 'images', 'documents', 'presentations', 'audio', 'videos',
]);

/** The message fields that hold files, and the fields of each entry that name its object. */
export const FILE_FIELDS: readonly string[] = Object.freeze(['attachments', 'images', 'files', 'audioFiles', 'videoFiles']);
const ENTRY_KEY_FIELDS: readonly string[] = Object.freeze(['storageKey', 'extractionKey', 'url', 'downloadUrl']);

/** The address the storage proxy serves a key at (stores/storageStore.js buildProxyUrl). */
const PROXY_PREFIX = '/api/storage/file/';
const MAX_KEY_LENGTH = 1024;

export const CONVERSATION_FILES_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS conversation_files (
        conversation_id TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (conversation_id, storage_key)
    )`,
    // "Does another conversation still hold this object?"
    `CREATE INDEX IF NOT EXISTS idx_conversation_files_key ON conversation_files (storage_key)`,
    `CREATE TABLE IF NOT EXISTS storage_object_deletions (
        storage_key TEXT PRIMARY KEY,
        queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_error TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_storage_object_deletions_due ON storage_object_deletions (next_attempt_at)`,
]);

/** The key a stored-file address or a key names, when it is a chat file under a person's own prefix; else null. */
export function chatFileKey(raw: unknown): string | null {
    if (typeof raw !== 'string' || !raw) return null;
    let key = raw;
    if (key.startsWith(PROXY_PREFIX)) {
        try {
            key = key.slice(PROXY_PREFIX.length).split('?')[0].split('/').map(decodeURIComponent).join('/');
        } catch {
            return null;
        }
    }
    if (key.length > MAX_KEY_LENGTH || key.includes('\\') || key.includes('\0')) return null;
    const parts = key.split('/');
    if (parts.length < 4 || parts[0] !== 'users' || !CHAT_FILE_FOLDERS.has(parts[2])) return null;
    if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
    return key;
}

/** The chat-file keys one message carries in its file fields, each once. */
export function fileKeysOfMessage(message: unknown): string[] {
    if (!message || typeof message !== 'object') return [];
    const keys = new Set<string>();
    for (const field of FILE_FIELDS) {
        const entries = (message as Record<string, unknown>)[field];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            for (const name of ENTRY_KEY_FIELDS) {
                const key = chatFileKey((entry as Record<string, unknown>)[name]);
                if (key) keys.add(key);
            }
        }
    }
    return [...keys];
}

type Query = (sql: string, params?: unknown[]) => Promise<unknown>;

/** Record the files of written messages: `pairs` are [conversation id, storage key]. */
export async function recordConversationFiles(query: Query, pairs: ReadonlyArray<readonly [string, string]>): Promise<void> {
    if (pairs.length === 0) return;
    await query(
        `INSERT INTO conversation_files (conversation_id, storage_key)
         SELECT c, k FROM unnest($1::text[], $2::text[]) AS t(c, k)
         ON CONFLICT DO NOTHING`,
        [pairs.map((p) => p[0]), pairs.map((p) => p[1])],
    );
}

/**
 * A file of a conversation that its stored messages do not carry (a streamed image whose upload finished after the
 * message was stored, a generated video): recorded while the conversation exists, so a delete that already ran
 * leaves no record behind.
 */
export async function recordFileOfConversation(query: Query, conversationId: string | null | undefined, key: unknown): Promise<void> {
    const k = chatFileKey(key);
    if (!k || !conversationId) return;
    await query(
        `INSERT INTO conversation_files (conversation_id, storage_key)
         SELECT $1::text, $2::text
          WHERE EXISTS (SELECT 1 FROM direct_conversations WHERE id = $1::text)
             OR EXISTS (SELECT 1 FROM agent_conversations WHERE id = $1::text)
         ON CONFLICT DO NOTHING`,
        [conversationId, k],
    );
}

/** How long the object of a card a turn replaced waits before the sweeper looks at it (longer than any turn). */
export const REPLACED_FILE_GRACE_SECONDS = 24 * 60 * 60;

/**
 * The object of a card a turn replaced (the same file built again, a version undo_file_change took back): queued
 * for the sweeper after REPLACED_FILE_GRACE_SECONDS. A stored message that names it by then keeps it, as the sweep
 * finds it in conversation_files. Only a chat file under `userId`'s own prefix.
 */
export async function queueReplacedFile(query: Query, key: unknown, userId: string | null | undefined, graceSeconds = REPLACED_FILE_GRACE_SECONDS): Promise<void> {
    const k = chatFileKey(key);
    if (!k || !userId || !k.startsWith(`users/${userId}/`)) return;
    await query(
        `INSERT INTO storage_object_deletions (storage_key, next_attempt_at) VALUES ($1, NOW() + make_interval(secs => $2))
         ON CONFLICT (storage_key) DO NOTHING`,
        [k, graceSeconds],
    );
}

/** The two writes above on the server's pool, for callers outside a transaction; an object, so a test can replace them. */
export const laterFileRecords = {
    record: (conversationId: string | null | undefined, key: unknown): Promise<void> => recordFileOfConversation(poolRun(), conversationId, key),
    queueReplaced: (key: unknown, userId: string | null | undefined): Promise<void> => queueReplacedFile(poolRun(), key, userId),
};

function poolRun(): Query {
    const db = nodeRequire('../../db.js') as { run: Query };
    return (sql, params) => db.run(sql, params);
}

interface Presence { files: boolean; assets: boolean; agent: boolean; direct: boolean }

async function presence(run: Query): Promise<Presence> {
    // Parameters keep db.run from reading the statement as schema work (it does so for a bare one).
    const res = await run(
        `SELECT to_regclass($1::text) IS NOT NULL AS files, to_regclass($2::text) IS NOT NULL AS assets,
                to_regclass($3::text) IS NOT NULL AS agent, to_regclass($4::text) IS NOT NULL AS direct`,
        ['conversation_files', 'image_assets', 'agent_conversations', 'direct_conversations'],
    ) as { rows?: Presence[] } | null;
    return res?.rows?.[0] ?? { files: false, assets: false, agent: false, direct: false };
}

/** The people whose own objects a conversation may queue: its owner and everyone who wrote in it. */
function writersOf(p: Presence): string {
    const owners = [
        ...(p.direct ? ['SELECT dc.user_id FROM direct_conversations dc WHERE dc.id = f.conversation_id'] : []),
        ...(p.agent ? ['SELECT ac.user_id FROM agent_conversations ac WHERE ac.id = f.conversation_id'] : []),
        `SELECT m.author_user_id FROM conversation_messages m WHERE m.conversation_id = f.conversation_id AND m.author_user_id IS NOT NULL`,
    ];
    return owners.join(' UNION ALL ');
}

/**
 * Queue the objects of the conversations `where` picks for the sweeper, and drop their file rows, through the
 * caller's `run` (its transaction). Runs before the messages and the conversations go: the writers are read
 * from them. Also queues the images registered to those conversations (image_assets); the sweeper removes
 * their rows with the objects.
 */
export async function queueConversationFiles(run: Query, where: string, params: unknown[]): Promise<void> {
    const p = await presence(run);
    if (p.files) {
        await run(
            `INSERT INTO storage_object_deletions (storage_key)
             SELECT DISTINCT f.storage_key FROM conversation_files f
              WHERE ${where}
                AND split_part(f.storage_key, '/', 2) IN (${writersOf(p)})
             ON CONFLICT (storage_key) DO NOTHING`,
            params,
        );
    }
    if (p.assets) {
        await run(
            `INSERT INTO storage_object_deletions (storage_key)
             SELECT DISTINCT a.storage_key FROM image_assets a WHERE ${where}
             ON CONFLICT (storage_key) DO NOTHING`,
            params,
        );
    }
    if (p.files) await run(`DELETE FROM conversation_files WHERE ${where}`, params);
}
