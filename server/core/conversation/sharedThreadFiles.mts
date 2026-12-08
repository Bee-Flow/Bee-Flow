/**
 * sharedThreadFiles.mts: may a project member open a colleague's chat file because a shared thread shows it?
 *
 * The storage proxy (routes/storageProxy.js) serves `users/<id>/...` to <id> alone. In a chat shared into a project,
 * every member reads the same rows, and those rows point at files under the prefix of the person who wrote them: the
 * pictures a web search kept, an image the AI made, an attachment, a built document. Every other member got a 403
 * and a broken image. The request now names the thread it was shown in (`?conv=<id>&type=agent|direct`), and the
 * proxy serves the file when ALL of these hold:
 *
 *   1. the key is a chat file (stores/agent/conversationFiles.mts chatFileKey: users/<owner>/<chat folder>/...);
 *   2. the viewer may read the thread and the thread is shared into a project
 *      (stores/agent/conversationAccess.js resolveConversationAccess: a project role, or the thread's owner);
 *   3. the key's owner wrote in the thread, and a row they wrote names the key: in a file field, or as the address
 *      the proxy serves it at. A row's writer is its author_user_id; NULL is the thread's owner, as everywhere.
 *
 * Anything else is the 403 it always was. A private thread, a thread of another organisation, a key the thread does
 * not name, a key named only in a row with another author: refused.
 *
 * Who wrote a row: every write into a shared thread sets it (stores/agent/sharedThreadWrite.mts). The rows a member's
 * turn adds carry that member, the owner's carry none, and a row already stored keeps its author whatever a caller's
 * copy of it says; the author is the session user the store was called for, never a field of the message. So the
 * files a member's own turn stored (under their prefix) are served to the others, and a row a member writes counts
 * as theirs, not as the owner's. Rows from before that rule, and rows written while the chat was private, count as
 * the owner's unless they say otherwise.
 *
 * Reading a thread means opening every row, so the keys it names are remembered per thread and per version
 * (`updated_at`, which every write moves): one read serves all the pictures of a thread. Only keys are kept, never
 * message text, and the access check runs on every request.
 */

import { createRequire } from 'node:module';
import { chatFileKey, fileKeysOfMessage } from '../../stores/agent/conversationFiles.mts';

const nodeRequire = createRequire(import.meta.url);

export type ThreadType = 'agent' | 'direct';

/** What resolveConversationAccess answers, as far as this module reads it. */
export interface ThreadAccess {
    id: string;
    ownerId: string;
    projectId: string | null;
    sharedScope: string;
    isOwner: boolean;
    updatedAt?: unknown;
}

export interface ThreadFileDeps {
    resolveAccess(conversationId: string, viewerId: string, type: ThreadType): Promise<ThreadAccess | null>;
    /** The thread's stored messages, opened for this viewer (the owner with their session key, a member without). */
    readMessages(access: ThreadAccess, type: ThreadType, viewerId: string, encryptionKey: string | null): Promise<unknown[]>;
}

export interface ThreadFileRequest {
    key: string;
    viewerId: string;
    /** `req.query.conv` as it came: anything but one short string is refused. */
    conversationId: unknown;
    /** `req.query.type` as it came: 'agent' or 'direct'. */
    type: unknown;
    encryptionKey?: string | null;
}

/** The address the proxy serves a key at (stores/storageStore.js buildProxyUrl). */
const PROXY_PREFIX = '/api/storage/file/';
/** Longest key the scan reads after the prefix (chatFileKey refuses longer ones). */
const MAX_SCAN = 1024;
const MAX_CONVERSATION_ID = 200;

/** A character encodeURIComponent leaves in a segment, `%`, or the `/` between segments. */
function isPathChar(code: number): boolean {
    return (code >= 48 && code <= 57) // 0-9
        || (code >= 65 && code <= 90) // A-Z
        || (code >= 97 && code <= 122) // a-z
        || '-_.!~*\'()%/'.includes(String.fromCharCode(code));
}

function addCandidate(encoded: string, into: Set<string>): void {
    let key: string;
    try {
        key = encoded.split('/').map(decodeURIComponent).join('/');
    } catch {
        return;
    }
    const k = chatFileKey(key);
    if (k) into.add(k);
}

/**
 * The chat-file keys that `text` names by their proxy address. A `)` or `'` may close the address (Markdown, HTML)
 * or belong to the name, so the key up to each of them counts as named too; a request still has to ask for the exact
 * key. Plain string scanning: the text is stored message content.
 */
export function keysNamedIn(text: string, into: Set<string> = new Set()): Set<string> {
    let at = text.indexOf(PROXY_PREFIX);
    while (at !== -1) {
        const start = at + PROXY_PREFIX.length;
        let end = start;
        while (end < text.length && end - start < MAX_SCAN && isPathChar(text.charCodeAt(end))) end++;
        const run = text.slice(start, end);
        addCandidate(run, into);
        for (let i = 0; i < run.length; i++) {
            if (run[i] === ')' || run[i] === '\'') addCandidate(run.slice(0, i), into);
        }
        at = text.indexOf(PROXY_PREFIX, Math.max(end, start));
    }
    return into;
}

/** Every chat-file key one stored message names: its file fields and the addresses anywhere in it. */
export function keysOfMessage(message: unknown): Set<string> {
    const keys = new Set(fileKeysOfMessage(message));
    let text = '';
    try {
        text = JSON.stringify(message) ?? '';
    } catch {
        return keys;
    }
    return keysNamedIn(text, keys);
}

/** The keys a thread names, by the person who wrote the row that names them. */
export function storedFileIndex(messages: readonly unknown[], ownerId: string): Map<string, Set<string>> {
    const index = new Map<string, Set<string>>();
    for (const m of messages) {
        if (!m || typeof m !== 'object') continue;
        const author = (m as { authorUserId?: unknown }).authorUserId;
        const writer = typeof author === 'string' && author ? author : ownerId;
        const keys = keysOfMessage(m);
        if (keys.size === 0) continue;
        const mine = index.get(writer) ?? new Set<string>();
        for (const k of keys) mine.add(k);
        index.set(writer, mine);
    }
    return index;
}

/** The thread a request names, or null when it names none (or names it in any other shape). */
function namedThread(conversationId: unknown, type: unknown): { id: string; type: ThreadType } | null {
    if (typeof conversationId !== 'string' || !conversationId || conversationId.length > MAX_CONVERSATION_ID) return null;
    if (type !== 'agent' && type !== 'direct') return null;
    return { id: conversationId, type };
}

/** The person whose prefix a chat-file key is under, or null when it is no chat file. */
function ownerOfChatFile(key: string): string | null {
    return chatFileKey(key) === key ? key.split('/')[1] : null;
}

const MEMO_SIZE = 64;
/** Per thread, version and kind of reader: the index of the keys it names. */
const memo = new Map<string, Promise<Map<string, Set<string>>>>();

function memoised(memoKey: string, build: () => Promise<Map<string, Set<string>>>): Promise<Map<string, Set<string>>> {
    const known = memo.get(memoKey);
    if (known) return known;
    const pending = build();
    memo.set(memoKey, pending);
    pending.catch(() => memo.delete(memoKey));
    while (memo.size > MEMO_SIZE) {
        const oldest = memo.keys().next().value;
        if (oldest === undefined) break;
        memo.delete(oldest);
    }
    return pending;
}

/** For tests: forget every remembered thread. */
export function forgetThreadFileIndexes(): void {
    memo.clear();
}

const versionOf = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));

/** The real stores. An object, so a test can swap a member. */
export const threadFileDeps: ThreadFileDeps = {
    resolveAccess: async (conversationId, viewerId, type) => {
        const { resolveConversationAccess } = nodeRequire('../../stores/agent/conversationAccess.js') as typeof import('../../stores/agent/conversationAccess.js');
        return await resolveConversationAccess(conversationId, viewerId, type) as ThreadAccess | null;
    },
    readMessages: async (access, type, viewerId, encryptionKey) => {
        const agentStore = nodeRequire('../../stores/agentStore.js') as {
            getConversationById(id: string, key: string | null, opts: { restore: boolean }): Promise<{ user_id?: string; messages?: unknown[] } | null>;
            getDirectConversation(id: string, userId: string, opts: { restore: boolean; encryptionKey: string | null }): Promise<{ user_id?: string; messages?: unknown[] } | null>;
        };
        // A member's own key never goes to the owner's crypto context (routes/agents/sharedThreadRead.js).
        const key = access.isOwner ? encryptionKey : null;
        const conv = type === 'agent'
            ? await agentStore.getConversationById(access.id, key, { restore: false })
            : await agentStore.getDirectConversation(access.id, viewerId, { restore: false, encryptionKey: key });
        if (!conv || conv.user_id !== access.ownerId) return [];
        return Array.isArray(conv.messages) ? conv.messages : [];
    },
};

/**
 * May `viewerId` read `key` because the thread the request names shows it? False for anything this module does not
 * positively allow, a failed read included.
 */
export async function mayReadThreadFile(request: ThreadFileRequest, deps: ThreadFileDeps = threadFileDeps): Promise<boolean> {
    const thread = namedThread(request.conversationId, request.type);
    const owner = ownerOfChatFile(request.key);
    if (!thread || !owner || !request.viewerId) return false;

    const access = await deps.resolveAccess(thread.id, request.viewerId, thread.type);
    if (!access || access.sharedScope !== 'project' || !access.projectId) return false;

    const reader = access.isOwner ? 'owner' : 'member';
    const memoKey = `${thread.type}:${access.id}:${versionOf(access.updatedAt)}:${reader}`;
    try {
        const index = await memoised(memoKey, async () =>
            storedFileIndex(await deps.readMessages(access, thread.type, request.viewerId, request.encryptionKey ?? null), access.ownerId));
        return index.get(owner)?.has(request.key) === true;
    } catch (err) {
        // A thread that cannot be opened (its project key unavailable, an envelope that will not open) shows nothing.
        const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <T>(label: string, err: unknown, value: T) => T };
        return fallback('core/conversation/sharedThreadFiles:read', err, false);
    }
}
