// Where a person may pick a folder from, from what the organisation offers them: their own drive (and, on OneDrive,
// what is shared with them) when own folders are allowed, and every shared location they may see.

import type { ConnectInput, DriveAccess, DriveOverview, DriveProvider, VisibleLocation } from '@/api/queries/driveFolders';
import type { PickedFolder } from './FolderPicker';

export interface Place {
    key: string;
    provider: DriveProvider;
    kind: 'own' | 'shared' | 'location';
    location?: VisibleLocation;
}

export function placesOf(overview: DriveOverview): Place[] {
    const places: Place[] = [];
    for (const provider of ['onedrive', 'nextcloud'] as const) {
        const offer = overview.providers[provider];
        if (!offer?.enabled) continue;
        if (offer.allowOwnFolders) {
            places.push({ key: `${provider}:own`, provider, kind: 'own' });
            if (provider === 'onedrive') places.push({ key: 'onedrive:shared', provider, kind: 'shared' });
        }
        for (const location of offer.locations) places.push({ key: `${provider}:loc:${location.id}`, provider, kind: 'location', location });
    }
    return places;
}

/** The most a folder picked in this place may be: the shared location's access, else what own folders may be. */
export function ceilingOf(overview: DriveOverview, place: Place): DriveAccess {
    if (place.kind === 'location') return place.location?.access ?? 'read';
    return overview.providers[place.provider]?.ownAccess ?? 'read';
}

/**
 * Whether there is anything to show the person: a folder they connected, or a place they may connect one from. An
 * answer without the overview's shape offers nothing.
 */
export function offersFolders(overview: DriveOverview | null | undefined): boolean {
    if (!overview?.providers || !Array.isArray(overview.connections)) return false;
    return overview.connections.length > 0 || placesOf(overview).length > 0;
}

/**
 * The body of the connect call for a folder picked in a place. No name: the server names it after the folder (or the
 * shared location at its top), and the person renames it later if they like.
 */
export function connectBodyOf(place: Place, picked: PickedFolder): ConnectInput {
    const body: ConnectInput = { provider: place.provider };
    if (place.kind === 'location' && place.location) body.locationId = place.location.id;
    if (place.provider === 'nextcloud') {
        if (picked.ref) body.path = picked.ref;
        return body;
    }
    if (picked.ref) body.itemId = picked.ref;
    if (place.kind !== 'location' && picked.driveId) body.driveId = picked.driveId;
    return body;
}
