/**
 * Connected drive folders (OneDrive, Nextcloud), read-only on the phone:
 * server/routes/driveConnections.mts.
 *
 *   GET /api/drive-connections               the person's connections (404: the server has the feature off)
 *   GET /api/drive-connections/:id/items     one level of a folder, live from the drive, page by page
 *   GET /api/drive-connections/:id/file      one file, read-only (?item=<ref>&download=1)
 *   GET /api/drive-connections/:id/preview   a Word, PowerPoint or .xls file as the converter's PDF (?item=&part=pdf)
 *
 * Connecting a folder needs the drive's folder picker and its sign-in, which
 * stay on the web.
 */

import { ApiError, api } from '@/core/api/client';
import { field, pick, shapeListOf } from '@/core/api/contract';
import { shareServerFile } from '@/core/api/shareFile';

import { fetchPdfAt, type Rendition } from './libraryFiles';

export type DriveProvider = 'nextcloud' | 'onedrive';

export interface DriveConnection {
    id: string;
    provider: DriveProvider;
    /** null while the row is locked (zero knowledge without the session key). */
    label: string | null;
    locked: boolean;
    /** 'ok', or why the folder cannot be read now. */
    status: string;
}

export interface DriveItem {
    name: string;
    type: 'folder' | 'file';
    /** What to send back as `parent` (a folder) or `item` (a file). */
    ref: string;
    format: string | null;
    size: number | null;
    modifiedAt: string | null;
    /** A known format within the size cap. */
    canOpen: boolean;
}

export interface DriveListing {
    items: DriveItem[];
    nextPage: string | null;
}

const readConnections = shapeListOf({
    id: field.str(''),
    provider: field.oneOf(['nextcloud', 'onedrive'] as const, 'nextcloud'),
    label: field.strOrNull,
    locked: field.bool(false),
    status: field.str('ok'),
});

const readItems = shapeListOf({
    name: field.str(''),
    type: field.oneOf(['folder', 'file'] as const, 'file'),
    ref: field.str(''),
    format: field.strOrNull,
    size: field.numOrNull,
    modifiedAt: field.strOrNull,
    canOpen: field.bool(false),
});

const base = (id: string) => `/api/drive-connections/${encodeURIComponent(id)}`;

/** The person's connected folders; null when this server has the feature off or no organisation for it. */
export async function listDriveConnections(signal?: AbortSignal): Promise<DriveConnection[] | null> {
    try {
        return readConnections(pick(await api.get<unknown>('/api/drive-connections', { signal }), 'connections'));
    } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.code === 'drive_no_organisation')) return null;
        throw err;
    }
}

export async function listDriveItems(id: string, parent: string | undefined, page: string | undefined, signal?: AbortSignal): Promise<DriveListing> {
    const answer = await api.get<unknown>(`${base(id)}/items`, { query: { parent, page }, signal });
    return { items: readItems(pick(answer, 'items')), nextPage: field.strOrNull(pick(answer, 'nextPage')) };
}

/** A file of the folder as it is, to the share sheet. */
export function shareDriveFile(id: string, item: DriveItem): Promise<string> {
    return shareServerFile(`${base(id)}/file?item=${encodeURIComponent(item.ref)}&download=1`, item.name);
}

/** The converter's PDF of a Word, PowerPoint or .xls file of the folder. */
export function fetchDrivePdf(id: string, item: DriveItem, signal?: AbortSignal): Promise<Rendition> {
    return fetchPdfAt(`${base(id)}/preview?item=${encodeURIComponent(item.ref)}&part=pdf`, `${item.name.replace(/\.[a-z0-9]{2,5}$/i, '')}.pdf`, signal);
}
