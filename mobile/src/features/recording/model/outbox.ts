/**
 * The outbox: recordings that exist only on this phone.
 *
 * This module exists because of one asymmetry. Everything else in Bee Flow is
 * a view onto server state — lose the local copy and you have lost nothing.
 * A meeting recording is the opposite: between "stop" and the server's 202,
 * the phone holds the ONLY copy of something that cannot be recreated. So:
 *
 *   - An entry is removed only after the server has acknowledged the upload.
 *     Not when the request is sent, not when the screen closes.
 *   - A failure leaves the entry AND the file exactly where they were, with a
 *     reason attached and a Retry that costs one tap.
 *   - The queue is persisted, so force-quitting the app mid-upload loses the
 *     progress bar and nothing else.
 *   - Deleting a recording is always an explicit, confirmed act by the user.
 *
 * State lives in zustand rather than React Query because it is not server
 * state: nothing here can be refetched, and a stale-time of any length would
 * be a lie. The store is a singleton so an upload survives navigating away
 * from the Meeting Notes tab.
 *
 * The queue belongs to one account on one server (`owner`, see accountScope):
 * it is stored under that owner, another account signed in on the phone gets
 * its own (empty) queue, and an upload only ever goes out under the session it
 * was recorded in. Signing out and choosing another server clear it, files
 * included (clearOutbox, run by the account-data clean-up in core/auth).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { create } from 'zustand';

import { ApiError } from '@/core/api/client';
import { describeError } from '@/core/api/errors';

import { deleteQuietly, fileExists } from './files';
import type { CaptureSettings, PendingRecording, TranscriptionAccepted } from './types';
import { uploadRecording } from '../api/upload';

/** The queue before it was kept per account: adopted once by the first owner that opens it. */
const LEGACY_STORAGE_KEY = 'beeflow.recordings.outbox.v1';
const STORAGE_PREFIX = 'beeflow.recordings.outbox.v2:';

/** Where `owner`'s queue is stored. */
export const outboxStorageKey = (owner: string): string => `${STORAGE_PREFIX}${owner}`;

/** What actually gets written to disk — the transient bits are recomputed. */
type PersistedEntry = Omit<PendingRecording, 'progress' | 'status'> & {
    status: 'queued' | 'failed';
};

export interface NewPendingRecording {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds: number;
    captureMode: 'recording' | 'upload';
    settings: CaptureSettings;
}

interface OutboxState {
    items: PendingRecording[];
    /** False until the persisted queue has been read back. */
    hydrated: boolean;
    /** The account and server the queue belongs to (accountScope); null before hydrate. */
    owner: string | null;
    /** Read `owner`'s queue back; a different owner than before starts from that owner's own queue. */
    hydrate: (owner: string | null) => Promise<void>;
    enqueue: (input: NewPendingRecording) => Promise<PendingRecording>;
    updateSettings: (id: string, patch: Partial<CaptureSettings>) => void;
    upload: (id: string, onAccepted?: (note: TranscriptionAccepted) => void) => Promise<void>;
    cancel: (id: string) => void;
    /** Deletes the entry AND the audio file. Irreversible; confirm first. */
    discard: (id: string) => Promise<void>;
    /**
     * The reconnect drain: retries, one at a time, only the entries the person
     * already asked to upload (`autoUpload`). Never a recording whose details
     * are still being filled in, one kept on the phone, a cancelled upload or
     * one the server refused for good.
     */
    uploadAll: (onAccepted?: (note: TranscriptionAccepted) => void) => Promise<void>;
}

/**
 * In-flight aborts, keyed by entry id.
 *
 * Outside the store on purpose: an AbortController is not state anyone renders
 * and putting it in the store would make every progress tick re-render on a
 * value nothing reads.
 */
const inFlight = new Map<string, AbortController>();

type SetState = (partial: Partial<OutboxState>) => void;
type GetState = () => OutboxState;

export const useOutbox = create<OutboxState>()((set, get) => ({
    items: [],
    hydrated: false,
    owner: null,

    hydrate: (owner) => hydrateOutbox(set, get, owner),

    enqueue: async (input) => {
        // One file, one entry. Two rows on one uri means the first upload's
        // cleanup (or a discard) deletes the audio the other still needs.
        const existing = get().items.find((item) => item.uri === input.uri);
        if (existing) return existing;
        const entry: PendingRecording = {
            id: Crypto.randomUUID(),
            ...input,
            createdAt: new Date().toISOString(),
            status: 'queued',
            progress: 0,
            attempts: 0,
            error: null,
            autoUpload: false,
        };
        const items = [entry, ...get().items];
        set({ items });
        await persist(get().owner, items);
        return entry;
    },

    updateSettings: (id, patch) => {
        const items = get().items.map((item) =>
            item.id === id ? { ...item, settings: { ...item.settings, ...patch } } : item,
        );
        set({ items });
        void persist(get().owner, items);
    },

    upload: (id, onAccepted) => {
        // An explicit request: from now on a reconnect may retry it. Persisted
        // now, so an app killed mid-upload still retries it after a restart.
        patchItem(set, get, id, { autoUpload: true });
        void persist(get().owner, get().items);
        return uploadEntry(set, get, id, onAccepted);
    },

    cancel: (id) => {
        // A cancel is the person saying "not now": the next reconnect must
        // not quietly start it again.
        patchItem(set, get, id, { autoUpload: false });
        inFlight.get(id)?.abort();
    },

    discard: async (id) => {
        inFlight.get(id)?.abort();
        const entry = get().items.find((item) => item.id === id);
        if (entry) deleteQuietly(entry.uri); // nothing left to delete is fine
        const items = get().items.filter((item) => item.id !== id);
        set({ items });
        await persist(get().owner, items);
    },

    uploadAll: async (onAccepted) => {
        // Sequential, oldest first. Parallel uploads of two 200 MB files over
        // one phone radio finish later than the same two in sequence, and both
        // progress bars crawl in a way that reads as "stuck".
        const pending = [...get().items]
            .filter((item) => item.status !== 'uploading' && item.autoUpload === true)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const item of pending) {
            // Read again: the person may have cancelled it while an earlier
            // one was uploading.
            if (get().items.find((current) => current.id === item.id)?.autoUpload !== true) continue;
            await uploadEntry(set, get, item.id, onAccepted);
        }
    },
}));

/** The entries stored under `key`, or none (missing or unreadable). */
async function readStored(key: string): Promise<PersistedEntry[]> {
    try {
        const raw = await AsyncStorage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as PersistedEntry[]) : [];
    } catch {
        return [];
    }
}

/** Read `owner`'s persisted queue back, once per owner. */
async function hydrateOutbox(set: SetState, get: GetState, owner: string | null): Promise<void> {
    if (get().hydrated && get().owner === owner) return;
    if (get().owner !== null && get().owner !== owner) {
        // Another account or server: what was in memory is not this owner's.
        for (const controller of inFlight.values()) controller.abort();
        set({ items: [] });
    }
    if (!owner) {
        set({ owner: null, hydrated: true });
        return;
    }
    const entries = await readStored(outboxStorageKey(owner));
    // The queue from before it was kept per account: it was recorded on this
    // phone, and the account that opens the queue first after the update is
    // the one it was recorded under. Adopted once, then the old key goes.
    const legacy = await readStored(LEGACY_STORAGE_KEY);
    if (legacy.length) entries.push(...legacy.filter((old) => !entries.some((entry) => entry.id === old.id)));
    const restored: PendingRecording[] = entries
        // A file that is no longer on disk cannot be uploaded and its row
        // would be a permanent, un-actionable failure. This happens when
        // the user clears app storage — rare, but a ghost row that can
        // never succeed is worse than no row.
        .filter((entry) => fileExists(entry.uri))
        .map((entry) => ({
            ...entry,
            // Anything that claimed to be uploading was killed with the
            // process. It is queued again, not failed: nothing went wrong,
            // the app just stopped existing.
            status: entry.status === 'failed' ? 'failed' : 'queued',
            progress: 0,
        }));
    // Queued in this run before the queue was read: kept, not overwritten.
    const pending = get().items.filter((item) => !restored.some((entry) => entry.id === item.id));
    const items = [...pending, ...restored];
    set({ items, owner, hydrated: true });
    if (items.length) await persist(owner, items);
    if (legacy.length) await AsyncStorage.removeItem(LEGACY_STORAGE_KEY).catch(() => undefined);
}

/**
 * Forget every queued recording on this phone, for every account, with its
 * audio file: sign-out and a server change call this. Uploads in flight stop.
 */
export async function clearOutbox(): Promise<void> {
    for (const controller of inFlight.values()) controller.abort();
    const uris = new Set(useOutbox.getState().items.map((item) => item.uri));
    useOutbox.setState({ items: [], hydrated: false, owner: null });
    let keys: string[] = [];
    try {
        keys = (await AsyncStorage.getAllKeys()).filter((key) => key === LEGACY_STORAGE_KEY || key.startsWith(STORAGE_PREFIX));
    } catch {
        keys = [];
    }
    for (const key of keys) for (const entry of await readStored(key)) uris.add(entry.uri);
    for (const uri of uris) deleteQuietly(uri);
    if (keys.length) await AsyncStorage.multiRemove(keys).catch(() => undefined);
}

async function uploadEntry(
    set: SetState,
    get: GetState,
    id: string,
    onAccepted?: (note: TranscriptionAccepted) => void,
): Promise<void> {
    const entry = get().items.find((item) => item.id === id);
    if (!entry || entry.status === 'uploading') return;

    const controller = new AbortController();
    inFlight.set(id, controller);
    patchItem(set, get, id, { status: 'uploading', progress: 0, error: null });

    try {
        const { uri, fileName, mimeType, captureMode, settings } = entry;
        const note = await uploadRecording(
            // The entry id rides along: a retry of the same recording (by hand,
            // or useDrainOnReconnect after a lost 202) gets the first note back.
            { uri, fileName, mimeType, captureMode, settings, clientUploadId: entry.id },
            {
                signal: controller.signal,
                onProgress: ({ fraction }) => {
                    // Only the in-flight row changes, and only when the bar
                    // would actually move a pixel.
                    const current = get().items.find((item) => item.id === id);
                    if (!current || current.status !== 'uploading') return;
                    if (Math.abs(current.progress - fraction) < 0.01 && fraction < 1) return;
                    patchItem(set, get, id, { progress: fraction });
                },
            },
        );

        // Acknowledged. Only NOW is it safe to delete the local file: the
        // server has the bytes and a note to write the transcript onto. (An
        // orphaned file wastes space; a lost note wastes a meeting.)
        deleteQuietly(entry.uri);
        const items = get().items.filter((item) => item.id !== id);
        set({ items });
        await persist(get().owner, items);
        onAccepted?.(note);
    } catch (err) {
        const cancelled = controller.signal.aborted;
        const current = get().items.find((item) => item.id === id);
        patchItem(set, get, id, {
            status: cancelled ? 'queued' : 'failed',
            autoUpload: !cancelled && !refusedForGood(err) && current?.autoUpload === true,
            progress: 0,
            attempts: (current?.attempts ?? 0) + 1,
            // describeError turns a 402 into "Plan limit reached" instead of
            // "HTTP 402" — this row is where the user reads it.
            error: cancelled ? null : describeError(err).message,
        });
        await persist(get().owner, get().items);
    } finally {
        inFlight.delete(id);
    }
}

/**
 * A refusal that the same request will get again: a 4xx other than 401 (the
 * session can be renewed), 408 (timeout) and 429 (slow down). Sending the
 * whole file again on every reconnect would only burn the person's data.
 */
function refusedForGood(err: unknown): boolean {
    if (!(err instanceof ApiError) || typeof err.status !== 'number') return false;
    return err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status);
}

function patchItem(
    set: SetState,
    get: GetState,
    id: string,
    patch: Partial<PendingRecording>,
): void {
    set({ items: get().items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
}

async function persist(owner: string | null, items: PendingRecording[]): Promise<void> {
    // Before hydrate there is no owner: the queue lives in memory until it is
    // known whose it is (hydrate then stores it).
    if (!owner) return;
    try {
        const persisted: PersistedEntry[] = items.map(({ progress: _progress, status, ...rest }) => ({
            ...rest,
            status: status === 'failed' ? 'failed' : 'queued',
        }));
        await AsyncStorage.setItem(outboxStorageKey(owner), JSON.stringify(persisted));
    } catch {
        // The in-memory queue is still correct and the files are still on disk;
        // only the survive-a-force-quit guarantee is lost. Not worth an alert.
    }
}
