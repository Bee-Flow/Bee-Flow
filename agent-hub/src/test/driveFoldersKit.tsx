// Test kit for the connected drive folders (components/driveFolders): a recording `fetch` that routes
// `METHOD /path` to an answer, so every request goes through the real typed client and the real error mapping, and
// fixtures in the wire shapes of api/queries/driveFolders.ts.

import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { DriveConnection, DriveItem, DriveOverview, PickerFolder } from '@/api/queries/driveFolders';
import type { AdminProvider, DrivePolicyView } from '@/api/queries/drivePolicy';
import { withQueryClient } from './queryWrapper';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from './recordingFetch';

export interface DriveCall extends RecordedCall { path: string; query: URLSearchParams }

type Answer = (call: DriveCall) => Response | Promise<Response>;

/** Route requests by `METHOD /path`; an unrouted request answers 404. */
export function stubDriveApi(routes: Record<string, Answer | unknown>): DriveCall[] {
    const calls: DriveCall[] = [];
    stubRecordingFetch(async (raw) => {
        const url = new URL(raw.url, 'http://test.local');
        const call: DriveCall = { ...raw, path: url.pathname, query: url.searchParams };
        calls.push(call);
        const route = routes[`${raw.method} ${url.pathname}`];
        if (route === undefined) return jsonResponse({ error: 'Not found' }, 404);
        if (route instanceof Response) return route.clone();
        return typeof route === 'function' ? (route as Answer)(call) : jsonResponse(route);
    });
    return calls;
}

/** A refusal in the drive routes' shape. */
export function refusal(status: number, code: string, details?: unknown): Response {
    return jsonResponse({ error: code, code, ...(details ? { details } : {}) }, status);
}

export function renderDrive(ui: ReactElement) {
    return render(withQueryClient(ui));
}

export function connection(over: Partial<DriveConnection> = {}): DriveConnection {
    return {
        id: 'dc_1', provider: 'onedrive', kind: 'own', locationId: null, providerId: 'plans', label: 'Plans', locked: false,
        access: 'read', maxAccess: 'read', status: 'ok', createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z', ...over,
    };
}

export function overview(over: Partial<DriveOverview> = {}): DriveOverview {
    return {
        providers: {
            onedrive: { enabled: true, allowOwnFolders: true, ownAccess: 'read', locations: [] },
            nextcloud: { enabled: true, allowOwnFolders: false, ownAccess: 'read', locations: [{ id: 'loc_fin', label: 'Finance', access: 'read' }] },
        },
        connections: [],
        ...over,
    };
}

export function folder(name: string, over: Partial<PickerFolder> = {}): PickerFolder {
    return { ref: name.toLowerCase(), providerId: name.toLowerCase(), name, connectable: true, driveId: 'd1', ...over };
}

export function item(name: string, over: Partial<DriveItem> = {}): DriveItem {
    return {
        ref: `/${name}`, providerId: name, name, type: 'file', size: 4096, modifiedAt: '2026-11-12T10:00:00.000Z', marker: `m-${name}`,
        webUrl: `https://drive.example.test/${encodeURIComponent(name)}`, format: name.split('.').pop() ?? null, canOpen: true, ...over,
    };
}

function off(): AdminProvider {
    return { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] };
}

export function policyView(over: Partial<Record<'onedrive' | 'nextcloud', Partial<AdminProvider>>> = {}): DrivePolicyView {
    return {
        providers: { onedrive: { ...off(), ...over.onedrive }, nextcloud: { ...off(), ...over.nextcloud } },
        sharepointAvailable: false, updatedAt: null, updatedBy: null,
    };
}

/** The integration-availability answer with both providers present unless told otherwise. */
export function availability({ nextcloud = true, microsoft = true } = {}) {
    const fam = (available: boolean) => ({ serverConfigured: available, inCeiling: true, available });
    return {
        orgId: 'org_a', homeOrg: true, degraded: false,
        families: { microsoft: fam(microsoft), nextcloud: fam(nextcloud) },
        nextcloud: { bound: nextcloud, apps: [], pairingAvailable: true },
        microsoft: { directoryConnected: microsoft }, github: { syncConfigured: false },
        signIn: { password: true, google: false, microsoft: microsoft, ssoLicensed: false }, integrations: {},
    };
}
