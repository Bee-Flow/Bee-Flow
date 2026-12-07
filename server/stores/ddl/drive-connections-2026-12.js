// @typecheck strict
/**
 * The folders a person connected from their own Nextcloud or OneDrive to the live folder view of Documents, as
 * idempotent boot DDL that stores/driveConnections.mts applies.
 *
 * One row per (organisation, person, provider, folder). A row holds where the folder is and the person's own label for it; it holds
 * no file, no file name below the folder and no credential. Every listing and every opened file is fetched from the
 * drive with that person's own credential at the moment they ask (core/documents/drives/).
 *
 * In clear: ids, owner, organisation, provider, kind, location id, access, timestamps and `target`, the opaque
 * provider ids only (Nextcloud `{ fileId }`, OneDrive `{ driveId, itemId }`). Sealed under the owner's encryption
 * tier (stores/driveConnectionCrypto.mts): `label` and, on Nextcloud, `target_path` (the folder's path in the
 * person's own tree). `target_key` is the folder's identity for the one-row-per-folder rule: a keyed HMAC of the
 * Nextcloud path (never the path or a plain hash of it), or the OneDrive drive and item id.
 *
 * `kind` is 'own' (a folder of the person's own drive, allowed when the organisation lets people connect their own
 * folders) or 'location' (inside a shared location the organisation's administrator allow-listed; `location_id`
 * names it). `target_key` is the folder's identity for the one-row-per-folder rule. `nc_instance_id` is the Nextcloud
 * the folder was connected from: a different instance later is refused, never read.
 *
 * Rows go with the person's account (stores/user/erasureCoverage.js, `deleted`), with the organisation
 * (stores/user/orgErasure.js) and with the administrator's kill switch.
 */

const DRIVE_CONNECTIONS_DDL = Object.freeze([
    `CREATE TABLE IF NOT EXISTS drive_connections (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('nextcloud', 'onedrive')),
        kind TEXT NOT NULL CHECK (kind IN ('own', 'location')),
        location_id TEXT,
        target JSONB NOT NULL,
        target_path TEXT,
        target_key TEXT NOT NULL,
        label TEXT NOT NULL,
        access TEXT NOT NULL DEFAULT 'read' CHECK (access IN ('read', 'read_write')),
        nc_instance_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE INDEX IF NOT EXISTS idx_drive_connections_user ON drive_connections (user_id, organization_id)',
    'CREATE INDEX IF NOT EXISTS idx_drive_connections_org ON drive_connections (organization_id, provider)',
    // One row per folder per person IN AN ORGANISATION: someone in two organisations (or moved to another one)
    // connects the same folder in each. The earlier index without the organisation refused that as a cap error.
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_drive_connections_org_target ON drive_connections (organization_id, user_id, provider, target_key)',
    'DROP INDEX IF EXISTS uq_drive_connections_target',
]);

module.exports = { DRIVE_CONNECTIONS_DDL };
