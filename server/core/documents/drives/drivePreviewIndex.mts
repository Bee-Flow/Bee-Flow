/**
 * Which pictures of drive files the document converter has stored, so they can go when the folder goes.
 *
 * Opening a Word or PowerPoint file of a connected folder in the viewer asks the converter for a PDF of it. The
 * converter keeps that PDF in its own cache under the viewer's prefix (`users/<id>/previews/<sha256>-<version>.pdf`,
 * core/documents/officeRender/cache.mts), the same cache a chat file's picture uses. For a drive file that is a copy
 * of its content in Bee Flow, so it is kept short and tied to the folder:
 *   - every stored picture is noted here: viewer, connection, provider and the hash of the bytes (no name, no path);
 *   - DRIVE_PREVIEW_CACHE_HOURS (24; 0 = removed right after it is served) after it was noted it is deleted;
 *   - disconnecting the folder, the kill switch of the provider and the removal of a shared location delete it at once.
 * A picture is only deleted when no other noted file of the same viewer has the same bytes. The same bytes uploaded
 * in a chat share the picture; that chat simply asks the converter again.
 *
 * The notes are one config row per organisation (`org_<id>_drive_previews`: ids and hashes only), removed with the
 * organisation (its `org_<id>_%` rows go with it).
 */

import { createRequire } from 'node:module';
import type { DriveProvider } from '../../../stores/driveConnections.mts';

const nodeRequire = createRequire(import.meta.url);
type Log = { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
const log = (): Log => nodeRequire('../../../telemetry/log.js') as Log;

const HOUR_MS = 60 * 60 * 1000;
/** Notes kept per organisation; past it the oldest picture goes first. */
export const MAX_NOTES_PER_ORG = 2000;
const ROW_PREFIX = 'org_';
const ROW_SUFFIX = '_drive_previews';

export interface PreviewNote {
    userId: string;
    connectionId: string;
    provider: DriveProvider;
    /** The shared location the connection belongs to, if any. */
    locationId?: string | null;
    sha: string;
    at: number;
}

export interface PreviewNoteRow { notes: PreviewNote[] }

export interface PreviewIndexDeps {
    /** Read-modify-write of one config row, one writer at a time (configStore.mutateConfig). */
    mutate: (key: string, fn: (current: PreviewNoteRow | null) => PreviewNoteRow) => Promise<unknown>;
    listRowKeys: (prefix: string) => Promise<string[]>;
    storage: {
        listDated: (prefix: string) => Promise<Array<{ key: string; lastModified: Date }>>;
        deleteFile: (key: string) => Promise<unknown>;
    };
    ttlHours: () => number;
    now?: () => number;
}

export interface DrivePreviewIndex {
    /** A picture of a drive file was stored for this viewer. */
    note(orgId: string, entry: Omit<PreviewNote, 'at'>): Promise<void>;
    purgeConnection(orgId: string, connectionId: string): Promise<number>;
    purgeOrgProvider(orgId: string, provider: DriveProvider): Promise<number>;
    /** Shared locations the administrator removed. */
    purgeLocations(orgId: string, provider: DriveProvider, locationIds: readonly string[]): Promise<number>;
    /** Delete every picture older than the setting, in every organisation. */
    sweep(): Promise<number>;
}

export const rowKey = (orgId: string): string => `${ROW_PREFIX}${orgId}${ROW_SUFFIX}`;

const isHex64 = (s: string): boolean => s.length === 64 && [...s].every((c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));
const isPlainId = (s: string): boolean => s.length > 0 && s.length <= 128 && [...s].every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_');

function notesOf(row: PreviewNoteRow | null): PreviewNote[] {
    return Array.isArray(row?.notes) ? row.notes.filter((n) => n && isPlainId(String(n.userId)) && isHex64(String(n.sha))) : [];
}

export function createDrivePreviewIndex(deps: PreviewIndexDeps): DrivePreviewIndex {
    const now = deps.now ?? Date.now;

    /** Delete the pictures of `gone` that no note in `kept` still needs. */
    async function deletePictures(gone: PreviewNote[], kept: PreviewNote[]): Promise<number> {
        const still = new Set(kept.map((n) => `${n.userId}|${n.sha}`));
        const targets = new Map<string, Set<string>>();
        for (const n of gone) {
            if (still.has(`${n.userId}|${n.sha}`)) continue;
            const shas = targets.get(n.userId) ?? new Set<string>();
            shas.add(n.sha);
            targets.set(n.userId, shas);
        }
        let deleted = 0;
        for (const [userId, shas] of targets) {
            const prefix = `users/${userId}/previews/`;
            for (const { key } of await deps.storage.listDated(prefix)) {
                const sha = key.slice(prefix.length, prefix.length + 64);
                if (!shas.has(sha) || key[prefix.length + 64] !== '-') continue;
                await deps.storage.deleteFile(key);
                deleted += 1;
            }
        }
        return deleted;
    }

    /** Take the notes `drop` picks out of an organisation's row, then delete their pictures. */
    async function dropNotes(orgId: string, drop: (n: PreviewNote) => boolean): Promise<number> {
        let gone: PreviewNote[] = [];
        let kept: PreviewNote[] = [];
        await deps.mutate(rowKey(orgId), (current) => {
            const notes = notesOf(current);
            gone = notes.filter(drop);
            kept = notes.filter((n) => !drop(n));
            return { notes: kept };
        });
        return gone.length ? deletePictures(gone, kept) : 0;
    }

    const expired = (n: PreviewNote, at: number): boolean => at - n.at >= deps.ttlHours() * HOUR_MS;

    return {
        async note(orgId, entry) {
            if (!isPlainId(entry.userId) || !isHex64(entry.sha)) return;
            if (deps.ttlHours() <= 0) {
                await deletePictures([{ ...entry, at: now() }], []);
                return;
            }
            let evicted: PreviewNote[] = [];
            let kept: PreviewNote[] = [];
            await deps.mutate(rowKey(orgId), (current) => {
                const notes = notesOf(current).filter((n) => !(n.userId === entry.userId && n.connectionId === entry.connectionId && n.sha === entry.sha));
                notes.push({ ...entry, at: now() });
                evicted = notes.length > MAX_NOTES_PER_ORG ? notes.splice(0, notes.length - MAX_NOTES_PER_ORG) : [];
                kept = notes;
                return { notes };
            });
            if (evicted.length) await deletePictures(evicted, kept);
        },
        purgeConnection: (orgId, connectionId) => dropNotes(orgId, (n) => n.connectionId === connectionId),
        purgeOrgProvider: (orgId, provider) => dropNotes(orgId, (n) => n.provider === provider),
        purgeLocations: (orgId, provider, locationIds) => (locationIds.length
            ? dropNotes(orgId, (n) => n.provider === provider && !!n.locationId && locationIds.includes(n.locationId))
            : Promise.resolve(0)),
        async sweep() {
            const at = now();
            let deleted = 0;
            for (const key of await deps.listRowKeys(ROW_PREFIX)) {
                if (!key.endsWith(ROW_SUFFIX)) continue;
                const orgId = key.slice(ROW_PREFIX.length, -ROW_SUFFIX.length);
                if (!orgId) continue;
                deleted += await dropNotes(orgId, (n) => expired(n, at));
            }
            return deleted;
        },
    };
}

/** The real index: configStore rows and the object storage. */
export function realDrivePreviewIndex(): DrivePreviewIndex {
    const configStore = nodeRequire('../../../stores/configStore.js') as {
        mutateConfig: (key: string, fn: (current: unknown) => unknown) => Promise<unknown>;
        listKeysWithPrefix: (prefix: string) => Promise<string[]>;
    };
    const { drivePreviewCacheHours } = nodeRequire('./driveLimits.mts') as typeof import('./driveLimits.mts');
    return createDrivePreviewIndex({
        mutate: (key, fn) => configStore.mutateConfig(key, (current) => fn(current as PreviewNoteRow | null)),
        listRowKeys: (prefix) => configStore.listKeysWithPrefix(prefix),
        storage: nodeRequire('../../../stores/storageStore.js') as PreviewIndexDeps['storage'],
        ttlHours: drivePreviewCacheHours,
    });
}

/** The hourly sweep (boot/startupPrunes.js). Deleting a missing object is harmless, so several replicas may run it. */
export function start(): void {
    const run = async (): Promise<void> => {
        try {
            const n = await realDrivePreviewIndex().sweep();
            if (n > 0) log().info(`[DrivePreviews] removed ${n} expired picture${n === 1 ? '' : 's'} of drive files`);
        } catch (err) {
            log().warn('[DrivePreviews] sweep failed:', (err as Error).message);
        }
    };
    setTimeout(run, 240_000).unref();
    setInterval(run, HOUR_MS).unref();
}
