/**
 * A Word, Excel or PowerPoint file still in the chat's composer, kept for a short while so the file panel can show it
 * before the message is sent (routes/filePreviewDrafts.mts). Its picture comes from the panel's own preview route, which
 * reads only keys under the person's own `users/<id>/` prefix; a draft lives there, under `users/<id>/drafts/`.
 *
 *   key      users/<id>/drafts/<written ms>-<random id>.<docx|xlsx|pptx>: no file name in it (the preview needs only
 *            the extension), and the time it was written, so a sweep needs nothing else to age it
 *   index    one config row per person who has drafts, `chat_draft_files_<id>`, holding their draft keys (shared by
 *            every replica; written through configStore.mutateConfig, one writer at a time per person)
 *   life     the composer deletes a draft when the file is sent or taken out; whatever is left (a closed tab) is
 *            deleted by the platform retention pass once older than CHAT_DRAFT_FILE_TTL_HOURS (default 24, 0 = keep
 *            until sent or removed); a person holds at most CHAT_DRAFT_FILE_MAX_PER_USER drafts (default 20,
 *            0 = no limit), the oldest goes first
 *
 * The sent message is uploaded with the turn as before; a draft is never the file the chat works on.
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { envCap } from '../../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

/** What a draft may be: the Office files the panel draws from the server (a PDF is drawn in the browser from its bytes). */
export const DRAFT_MIMES: Readonly<Record<string, string>> = Object.freeze({
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});

const INDEX_PREFIX = 'chat_draft_files_';
const HOUR_MS = 60 * 60 * 1000;

/** How long a draft nobody deleted is kept, in ms; 0: until it is sent or removed. */
export function draftTtlMs(env: Record<string, string | undefined> = process.env): number {
    return envCap('CHAT_DRAFT_FILE_TTL_HOURS', 24, env) * HOUR_MS;
}

/** How many drafts one person holds at most; 0: no limit. */
export function draftsPerUser(env: Record<string, string | undefined> = process.env): number {
    return envCap('CHAT_DRAFT_FILE_MAX_PER_USER', 20, env);
}

/** The prefix of a person's drafts. */
export const draftPrefix = (userId: string): string => `users/${userId}/drafts/`;

/** The key of a new draft of this kind. */
export function draftKey(userId: string, extension: string, now: number = Date.now(), id: string = crypto.randomUUID()): string {
    return `${draftPrefix(userId)}${now}-${id}.${extension}`;
}

/** When a draft was written (ms), from its key; null for a key that is not one. */
export function draftWrittenAt(key: string): number | null {
    const at = key.indexOf('/drafts/');
    const name = at >= 0 ? key.slice(at + '/drafts/'.length) : '';
    const dash = name.indexOf('-');
    const stamp = dash > 0 ? name.slice(0, dash) : '';
    if (!stamp || [...stamp].some((c) => c < '0' || c > '9')) return null;
    return Number(stamp);
}

/** Is this key one of this person's drafts? (The caller has checked it is under their own prefix.) */
export const isDraftOf = (key: string, userId: string): boolean => key.startsWith(draftPrefix(userId)) && draftWrittenAt(key) !== null;

/** The extension a draft of this upload gets, or null when it may not be one: name and declared type must agree. */
export function draftExtension(fileName: string, mime: string): string | null {
    const dot = fileName.lastIndexOf('.');
    const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
    return Object.hasOwn(DRAFT_MIMES, ext) && DRAFT_MIMES[ext] === mime ? ext : null;
}

export interface DraftIndex {
    /** Add a key; returns the keys to delete because the person holds too many (oldest first). */
    add(userId: string, key: string, max: number): Promise<string[]>;
    remove(userId: string, key: string): Promise<void>;
    /** Everyone with drafts, and theirs. */
    all(): Promise<Array<{ userId: string; keys: string[] }>>;
}

interface ConfigStore {
    mutateConfig: (key: string, fn: (current: unknown) => unknown) => Promise<unknown>;
    getConfigFresh: (key: string) => Promise<unknown>;
    deleteConfig: (key: string) => Promise<unknown>;
    listKeysWithPrefix: (prefix: string) => Promise<string[]>;
}

const keysIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : []);
const byAge = (a: string, b: string) => (draftWrittenAt(a) ?? 0) - (draftWrittenAt(b) ?? 0);

/** The index in config rows, one per person. */
export function configDraftIndex(store: ConfigStore = nodeRequire('../../../stores/configStore.js') as ConfigStore): DraftIndex {
    const rowOf = (userId: string) => `${INDEX_PREFIX}${userId}`;
    return {
        async add(userId, key, max) {
            let over: string[] = [];
            await store.mutateConfig(rowOf(userId), (current) => {
                const keys = [...keysIn(current).filter((k) => k !== key), key].sort(byAge);
                over = max > 0 && keys.length > max ? keys.slice(0, keys.length - max) : [];
                return keys.slice(over.length);
            });
            return over;
        },
        async remove(userId, key) {
            const left = keysIn(await store.mutateConfig(rowOf(userId), (current) => keysIn(current).filter((k) => k !== key)));
            if (!left.length) await store.deleteConfig(rowOf(userId));
        },
        async all() {
            const rows = await store.listKeysWithPrefix(INDEX_PREFIX);
            const out: Array<{ userId: string; keys: string[] }> = [];
            for (const row of rows) out.push({ userId: row.slice(INDEX_PREFIX.length), keys: keysIn(await store.getConfigFresh(row)) });
            return out;
        },
    };
}

/** The previews of a swept draft, through ./previewCleanup.mts over the real storage. */
function realPreviews() {
    const cleanup = nodeRequire('./previewCleanup.mts') as typeof import('./previewCleanup.mts');
    return { hash: (key: string) => cleanup.hashOfObject(key), remove: (userId: string, hash: string) => cleanup.removePreviewsOf(userId, [hash]) };
}

type DraftPreviews = { hash(key: string): Promise<string | null>; remove(userId: string, hash: string): Promise<unknown> };

/** A draft and the previews made of it (./previewCleanup.mts): a draft nobody sent leaves nothing behind. */
async function removeDraftAndPreviews(on: { store: DraftStorage; previews: DraftPreviews | null }, userId: string, key: string): Promise<void> {
    const hash = on.previews ? await on.previews.hash(key).catch(() => null) : null;
    await on.store.deleteFile(key).catch(() => undefined);
    if (on.previews && hash) await on.previews.remove(userId, hash).catch(() => undefined);
}

export interface DraftStorage {
    isAvailable: () => boolean;
    deleteFile: (key: string) => Promise<unknown>;
}

/**
 * Delete every draft older than CHAT_DRAFT_FILE_TTL_HOURS (the platform retention pass, jobs/platformRetention.js).
 * @returns how many drafts were deleted
 */
export async function sweepStaleChatDrafts(
    { storage, index, now = Date.now(), env = process.env, previews = storage ? null : realPreviews() }: {
        storage?: DraftStorage; index?: DraftIndex; now?: number; env?: Record<string, string | undefined>;
        previews?: DraftPreviews | null;
    } = {},
): Promise<number> {
    const ttl = draftTtlMs(env);
    if (ttl <= 0) return 0;
    const store = storage ?? (nodeRequire('../../../stores/storageStore.js') as DraftStorage);
    if (!store.isAvailable()) return 0;
    const drafts = index ?? configDraftIndex();
    let deleted = 0;
    for (const { userId, keys } of await drafts.all()) {
        for (const key of keys) {
            if ((draftWrittenAt(key) ?? 0) > now - ttl) continue;
            await removeDraftAndPreviews({ store, previews }, userId, key);
            await drafts.remove(userId, key);
            deleted += 1;
        }
    }
    return deleted;
}
