/**
 * The seam where a sealed cache of the bytes of drive files would plug in (per file version, purged on disconnect,
 * kill switch, lost access or a file gone from the drive). There is none: every open fetches the bytes from the drive
 * with the viewer's own credential and streams them straight through.
 *
 * Opening a file calls these at the points a cache of the file's own bytes would need:
 *   cachedPreview(key)       before a file is fetched (answers null: no cache)
 *   afterOpen(key)           after a file was served (does nothing)
 * The converter's pictures of Office files are a separate thing: they are noted and deleted with the folder by
 * drivePreviewIndex.mts. The key holds ids and the change marker only.
 */

export interface DrivePreviewKey {
    viewerId: string;
    connectionId: string;
    providerId: string;
    marker: string | null;
}

export async function cachedPreview(key: DrivePreviewKey): Promise<null> {
    void key;
    return null;
}

export async function afterOpen(key: DrivePreviewKey): Promise<void> {
    void key;
}
