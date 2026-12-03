/**
 * The settings of the live folder view of Documents (Nextcloud and OneDrive folders), read fresh on every call so a
 * test or an operator change takes effect without a restart. Every cap: a whole number, 0 = no cap. Documented in
 * docs/docs/self-hosting/env.md and the example env files.
 *
 *   DRIVE_CONNECTIONS_ENABLED            on unless 0/false/off: off hides the whole feature on this server (404)
 *   DRIVE_MAX_CONNECTIONS_PER_USER       folders one person may connect (default 50)
 *   DRIVE_MAX_CONNECTIONS_PER_ORG        folders one organisation may have connected in all (default 5000)
 *   DRIVE_LIST_PAGE_SIZE                 items per page of a live listing (default 200; 0 = the drive's own page)
 *   DRIVE_OPEN_MAX_MB                    the largest file the viewer opens (default 100)
 *   DRIVE_PREVIEW_CACHE_HOURS            how long the converter's picture of an opened Word or PowerPoint file of a
 *                                        connected folder is kept (default 24; 0 = removed right after it is served)
 */

import { envInt } from '../../../utils/envNumber.mts';

const OFF_WORDS = new Set(['0', 'false', 'off', 'no']);

/** Is the feature switched on for this server? */
export function drivesEnabled(env: Record<string, string | undefined> = process.env): boolean {
    const raw = String(env.DRIVE_CONNECTIONS_ENABLED ?? '').trim().toLowerCase();
    return !OFF_WORDS.has(raw);
}

export function maxConnectionsPerUser(): number {
    return envInt('DRIVE_MAX_CONNECTIONS_PER_USER', 50, { min: 0 });
}

export function maxConnectionsPerOrg(): number {
    return envInt('DRIVE_MAX_CONNECTIONS_PER_ORG', 5000, { min: 0 });
}

/** Items per page; 0 = no page size from Bee Flow (Nextcloud: the whole level; OneDrive: Graph's own page). */
export function listPageSize(): number {
    return envInt('DRIVE_LIST_PAGE_SIZE', 200, { min: 0, max: 5000 });
}

/** The largest file the viewer opens, in bytes; 0 = no cap. */
export function openMaxBytes(): number {
    return envInt('DRIVE_OPEN_MAX_MB', 100, { min: 0 }) * 1024 * 1024;
}

/** Hours a picture of a drive file made by the document converter is kept; 0 = removed as soon as it is served. */
export function drivePreviewCacheHours(): number {
    return envInt('DRIVE_PREVIEW_CACHE_HOURS', 24, { min: 0, max: 24 * 30 });
}
