/**
 * The seam where the sealed preview cache of drive files plugs in (24 hours, per file version, purged on disconnect,
 * kill switch, lost access or a file gone from the drive). It is built on top of the Office preview work, which is
 * not here yet; until then nothing is cached or stored: every open fetches the bytes from the drive with the viewer's
 * own credential and streams them straight through.
 *
 * The live folder view calls these at the points the cache needs:
 *   cachedPreview(key)       before a file is fetched (answers null: no cache)
 *   afterOpen(key)           after a file was served (does nothing)
 *   purgeConnection(id)      when a connection is removed (does nothing)
 *   purgeOrgProvider(org,p)  when the administrator disconnects everything for a provider (does nothing)
 * The preview branch replaces the bodies, not the call sites. The key holds ids and the change marker only.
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

export async function purgeConnection(connectionId: string): Promise<void> {
    void connectionId;
}

export async function purgeOrgProvider(organizationId: string, provider: string): Promise<void> {
    void organizationId;
    void provider;
}
