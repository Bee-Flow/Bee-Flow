// The shapes of an organisation's Entra ID group sync as the
// organisation-scoped routes answer them (server/routes/orgAzureConfig.js,
// usecases/orgAzureSyncView.js).

export interface GroupSyncSettings {
    destructiveSync: boolean;
    autoActivateUsers: boolean;
    periodicSync: boolean;
    syncIntervalHours: number;
}

export interface GroupSyncStatus {
    lastSyncAt?: string;
    lastSyncResult?: string;
    syncedGroups?: number;
    syncedUsers?: number;
    errors?: unknown[];
    /** GET …/sync-groups/status answers the number of errors of the last run, not their text. */
    errorCount?: number;
    /** What the brake on mass removal held back in the last run, or null. */
    heldBack?: HeldBack | null;
}

/** A run that would remove this many of the synced group memberships at once removed nothing. */
export interface HeldBack {
    removals: number;
    memberships: number;
}

export interface SyncResult {
    synced?: { groups?: number; users?: number };
    details?: string[];
    heldBack?: HeldBack;
}
