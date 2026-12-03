/**
 * The files of a person's own chats, for the Documents overview: per conversation a skeleton of its
 * messages that carries only the file fields (usecases/files/myFilesSkeleton.mts). The client builds the
 * file rows and their versions from those with the code the chat itself uses; there is no table of chat
 * files and none is made here.
 *
 *   listMyFiles({ userId, encryptionKey, before }, deps?)
 *     -> { conversations, window, more, before }
 *
 * Which conversations: the person's own direct conversations and their own agent conversations
 * (`user_id` = them), not a Cowork run's thread (`origin` set). A conversation another member shared into
 * a project is that member's, so it is never read. An incognito chat stores no conversation, so there is
 * nothing of it to read. Bee Flow keeps conversations until they are deleted (no organisation retention
 * period applies to them), so no age filter applies.
 *
 * The window: newest first by `updated_at`, at most DOCUMENTS_CHAT_FILE_WINDOW conversations per request
 * (0 = all). `more` says older ones exist that this request did not read; `before` (the `updated_at` of the
 * oldest conversation read, to the microsecond) asks for the next window. Only conversations with at least
 * one file come back, so a window can answer fewer conversations than it read.
 *
 * Opening: titles with the owner's context, message meta with the conversation's own (the project's key
 * for one shared into a project), legacy blobs as the conversation stores open them. Message content is
 * never read. Under zero-knowledge encryption without the session key, the person's own conversations
 * cannot be opened: that is the 423 `document_encryption_key_unavailable` the client unlocks on.
 */
import { createRequire } from 'node:module';
import { READ_ORDER } from '../../stores/agent/conversationOrder.mts';
import { envInt } from '../../utils/envNumber.mts';
import { fileSkeletonOf, type SkeletonMessage } from './myFilesSkeleton.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const log = nodeRequire('../../telemetry/log') as { warn: (...args: unknown[]) => void };

type Kind = 'direct' | 'agent';

interface CryptoContext { key: Buffer | null; backgroundKey?: Buffer | null; tier: string }

interface ConversationRow {
    kind: Kind;
    id: string;
    agent_id: string | null;
    title: string | null;
    updated_iso: string;
    project_id: string | null;
    crypto_scope: string | null;
    messages_migrated: boolean | null;
    messages_json: string | null;
}

interface MessageRow { role: string; conversation_type: string | null; meta_json: string | null; created_at: unknown }

export interface MyFilesConversation {
    id: string;
    kind: Kind;
    agentId?: string;
    title: string;
    updatedAt: string;
    projectId: string | null;
    messages: SkeletonMessage[];
}

export interface MyFiles {
    conversations: MyFilesConversation[];
    /** The most conversations one request reads (0 = no limit). */
    window: number;
    /** Older conversations exist that this request did not read. */
    more: boolean;
    /** The cursor for the next request, or null when there is nothing older. */
    before: string | null;
}

export interface MyFilesRequest { userId: string; encryptionKey?: string | null; before?: string | null }

export interface MyFilesDeps {
    getAll: (sql: string, params: unknown[]) => Promise<unknown[]>;
    resolveCrypto: (args: { userId: string; encryptionKey?: string | null; projectKeyFor?: { projectId: string } }) => Promise<CryptoContext>;
    openTitle: (stored: string | null, id: string, type: Kind, ctx: CryptoContext) => string | null | undefined;
    openMeta: (stored: string | null, conversationId: string, type: string, ctx: CryptoContext) => string | null;
    openBlob: (stored: string, encryptionKey: string | null, conversationId: string, userId: string) => { ok: boolean; json: string };
    window: () => number;
}

export const WINDOW_ENV = 'DOCUMENTS_CHAT_FILE_WINDOW';
export const DEFAULT_WINDOW = 100;
/** The code the client recognises as "this session holds no encryption key" (stores/lib/documentCrypto.js). */
export const KEY_UNAVAILABLE_CODE = 'document_encryption_key_unavailable';
const KEY_UNAVAILABLE_TEXT = 'Your encryption key is not loaded in this session. Sign in again (or enter your encryption PIN) to unlock it, then try again.';
/** A conversation that will not open is left out (one unreadable chat must not take down the list); anything else fails the request. */
const UNREADABLE = new Set(['FIELD_DECRYPT_FAILED', 'PROJECT_KEY_UNAVAILABLE']);

function defaults(): MyFilesDeps {
    const db = nodeRequire('../../db.js') as { getAll: MyFilesDeps['getAll'] };
    const messageCrypto = nodeRequire('../../stores/agent/messageCrypto.js') as {
        resolveCrypto: MyFilesDeps['resolveCrypto'];
        conversationKey: (dek: Buffer, conversationId: string) => Buffer;
        messageAad: (conversationId: string, type: string, field: string) => string;
    };
    const { decryptField } = nodeRequire('../../stores/lib/fieldEnvelope.js') as { decryptField: (stored: string | null, opts: { key: Buffer | null; aad: string }) => string | null };
    const { openTitle } = nodeRequire('../../stores/agent/conversationTitle.js') as { openTitle: MyFilesDeps['openTitle'] };
    const { tryDecryptMessages } = nodeRequire('../../stores/agent/messageEncryption.js') as { tryDecryptMessages: MyFilesDeps['openBlob'] };
    return {
        getAll: (sql, params) => db.getAll(sql, params),
        resolveCrypto: (args) => messageCrypto.resolveCrypto(args),
        openTitle,
        // The message store's own sealing of meta_json (stores/agent/conversationMessages.js rowToMessage).
        openMeta: (stored, conversationId, type, ctx) => decryptField(stored, {
            key: ctx.key ? messageCrypto.conversationKey(ctx.key, conversationId) : null,
            aad: messageCrypto.messageAad(conversationId, type, 'meta'),
        }),
        openBlob: tryDecryptMessages,
        window: () => envInt(WINDOW_ENV, DEFAULT_WINDOW, { min: 0 }),
    };
}

/** One table's rows of the person's own chats; `$1` the person, `$2` (when given) the cursor. */
function ownRowsSql(kind: Kind, withCursor: boolean): string {
    const table = kind === 'direct' ? 'direct_conversations' : 'agent_conversations';
    const agent = kind === 'agent' ? 'c.agent_id' : 'NULL::text';
    const chatsOnly = kind === 'agent' ? 'AND c.origin IS NULL' : '';
    return `SELECT '${kind}'::text AS kind, c.id, ${agent} AS agent_id, c.title, c.updated_at, c.project_id, c.crypto_scope,
               c.messages_migrated, CASE WHEN c.messages_migrated THEN NULL ELSE c.messages_json END AS messages_json
          FROM ${table} c
         WHERE c.user_id = $1 ${chatsOnly} ${withCursor ? 'AND c.updated_at < $2::timestamptz' : ''}`;
}

/** The window of the person's own conversations, newest first, with one more row to tell whether older ones exist. */
async function readWindow(deps: MyFilesDeps, userId: string, before: string | null, window: number): Promise<{ rows: ConversationRow[]; more: boolean }> {
    const withCursor = !!before;
    const limit = window > 0 ? `LIMIT ${window + 1}` : '';
    const rows = await deps.getAll(`
        SELECT kind, id, agent_id, title, project_id, crypto_scope, messages_migrated, messages_json,
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_iso
          FROM (${ownRowsSql('direct', withCursor)} UNION ALL ${ownRowsSql('agent', withCursor)}) own
         ORDER BY updated_at DESC, id DESC
         ${limit}`, withCursor ? [userId, before] : [userId]) as ConversationRow[];
    const more = window > 0 && rows.length > window;
    return { rows: more ? rows.slice(0, window) : rows, more };
}

const projectKeyed = (row: ConversationRow): boolean => row.crypto_scope === 'project' && !!row.project_id;

/** The context that opens a conversation's messages: the project's for one shared into a project, else the owner's. */
async function messageCrypto(row: ConversationRow, owner: CryptoContext, userId: string, deps: MyFilesDeps): Promise<CryptoContext> {
    return projectKeyed(row) ? deps.resolveCrypto({ userId, projectKeyFor: { projectId: row.project_id as string } }) : owner;
}

const isoOf = (v: unknown): string | undefined => {
    const at = v instanceof Date ? v : typeof v === 'string' ? new Date(v) : null;
    return at && !Number.isNaN(at.getTime()) ? at.toISOString() : undefined;
};

function parsedMeta(text: string | null): Record<string, unknown> {
    try {
        const meta = JSON.parse(text || '{}') as unknown;
        return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

/** The stored messages of a conversation that moved into message rows: role and meta, never the content column. */
async function rowMessages(row: ConversationRow, ctx: CryptoContext, deps: MyFilesDeps): Promise<unknown[]> {
    const typeClause = row.kind === 'direct' ? "AND conversation_type = 'direct'" : '';
    const rows = await deps.getAll(
        `SELECT role, conversation_type, meta_json, created_at FROM conversation_messages
          WHERE conversation_id = $1 AND role IN ('user', 'assistant') ${typeClause} ${READ_ORDER}`,
        [row.id]) as MessageRow[];
    return rows.map((m) => {
        const meta = parsedMeta(deps.openMeta(m.meta_json, row.id, m.conversation_type || 'agent', ctx));
        return { ...meta, role: m.role, timestamp: meta.timestamp ?? isoOf(m.created_at) };
    });
}

/** The messages of a conversation still held in its legacy blob, or null when the blob will not open. */
function blobMessages(row: ConversationRow, req: MyFilesRequest, deps: MyFilesDeps): unknown[] | null {
    const opened = deps.openBlob(row.messages_json || '[]', req.encryptionKey || null, row.id, req.userId);
    if (!opened.ok) return null;
    try {
        const parsed = JSON.parse(opened.json) as unknown;
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return null;
    }
}

async function storedMessages(row: ConversationRow, ctx: CryptoContext, req: MyFilesRequest, deps: MyFilesDeps): Promise<unknown[] | null> {
    try {
        return row.messages_migrated ? await rowMessages(row, ctx, deps) : blobMessages(row, req, deps);
    } catch (err) {
        if (!UNREADABLE.has(String((err as { code?: unknown }).code))) throw err;
        log.warn('[MyFiles] a conversation could not be opened and is left out:', row.id, (err as Error).message);
        return null;
    }
}

async function conversationOf(row: ConversationRow, owner: CryptoContext, req: MyFilesRequest, deps: MyFilesDeps): Promise<MyFilesConversation | null> {
    const ctx = await messageCrypto(row, owner, req.userId, deps).catch((err: unknown) => {
        if (!UNREADABLE.has(String((err as { code?: unknown }).code))) throw err;
        return null;
    });
    const messages = ctx ? await storedMessages(row, ctx, req, deps) : null;
    const skeleton = (messages ?? []).map((m) => fileSkeletonOf(m, req.userId)).filter((m): m is SkeletonMessage => m !== null);
    if (!skeleton.length) return null;
    return {
        id: row.id,
        kind: row.kind,
        ...(row.kind === 'agent' && row.agent_id ? { agentId: row.agent_id } : {}),
        title: deps.openTitle(row.title, row.id, row.kind, owner) || '',
        updatedAt: row.updated_iso,
        projectId: row.project_id || null,
        messages: skeleton,
    };
}

/** The person's own chat files, one window of conversations at a time. */
export async function listMyFiles(req: MyFilesRequest, over: Partial<MyFilesDeps> = {}): Promise<MyFiles> {
    const deps: MyFilesDeps = { ...defaults(), ...over };
    const window = deps.window();
    const { rows, more } = await readWindow(deps, req.userId, req.before || null, window);
    const owner = await deps.resolveCrypto({ userId: req.userId, encryptionKey: req.encryptionKey || null });
    if (owner.tier === 'zk' && !owner.key && rows.some((row) => !projectKeyed(row))) {
        throw new HttpError(423, KEY_UNAVAILABLE_CODE, KEY_UNAVAILABLE_TEXT);
    }
    const conversations: MyFilesConversation[] = [];
    for (const row of rows) {
        const conv = await conversationOf(row, owner, req, deps);
        if (conv) conversations.push(conv);
    }
    return { conversations, window, more, before: more ? (rows[rows.length - 1]?.updated_iso ?? null) : null };
}
