/**
 * The organisation administrator's side of the live folder view: read the policy with, per shared location, how many
 * people connected it; replace one provider's policy; and the kill switch that switches a provider off and removes
 * every connection of it in the organisation.
 *
 * Replacing a provider's policy removes the connections of shared locations that are no longer listed (counted from
 * the rows, so a retry after a failure still cleans up), and those of a location pointed at another folder. Switching a provider off keeps the connections, hidden and
 * unusable, so switching it on again restores what people chose; the kill switch is the way to remove them.
 */

import type { DriveProvider } from '../../../stores/driveConnections.mts';
import {
    DRIVE_PROVIDERS, normaliseLocations, saveDrivePolicy,
    type Audience, type DriveAccess, type DrivePolicy, type LocationTarget, type ProviderPolicy, type ProviderPolicyInput,
} from './drivePolicy.mts';
import type { DriveDeps } from './driveDeps.mts';

export interface AdminLocation {
    id: string;
    label: string;
    access: DriveAccess;
    audience: Audience;
    path?: string;
    driveId?: string;
    itemId?: string;
    connectedPeople: number;
}

export interface AdminProvider {
    enabled: boolean;
    allowOwnFolders: boolean;
    ownAccess: DriveAccess;
    locations: AdminLocation[];
}

export interface AdminView {
    providers: Record<DriveProvider, AdminProvider>;
    sharepointAvailable: false;
    updatedAt: string | null;
    updatedBy: string | null;
}

async function viewOf(deps: DriveDeps, orgId: string, policy: DrivePolicy): Promise<AdminView> {
    const providers = {} as Record<DriveProvider, AdminProvider>;
    for (const p of DRIVE_PROVIDERS) {
        const pp = policy.providers[p];
        const counts = pp.locations.length ? await deps.store.countByLocation(orgId, p) : {};
        providers[p] = {
            enabled: pp.enabled,
            allowOwnFolders: pp.allowOwnFolders,
            ownAccess: pp.ownAccess,
            locations: pp.locations.map((l) => ({
                id: l.id, label: l.label, access: l.access, audience: l.audience,
                ...(l.target.path !== undefined ? { path: l.target.path } : {}),
                ...(l.target.driveId !== undefined ? { driveId: l.target.driveId, itemId: l.target.itemId } : {}),
                connectedPeople: counts[l.id] || 0,
            })),
        };
    }
    return { providers, sharepointAvailable: false, updatedAt: policy.updatedAt, updatedBy: policy.updatedBy };
}

/** The organisation's policy as the admin screen shows it. */
export async function adminView(deps: DriveDeps, orgId: string): Promise<AdminView> {
    return viewOf(deps, orgId, await deps.getPolicy(orgId));
}

const sameTarget = (a: LocationTarget, b: LocationTarget): boolean =>
    (a.path ?? null) === (b.path ?? null) && (a.driveId ?? null) === (b.driveId ?? null) && (a.itemId ?? null) === (b.itemId ?? null);

/**
 * Replace one provider's policy (audited). Connections of locations no longer listed are removed, and so are those of a
 * location that now points at another folder: they were made inside the old folder, which is no longer shared.
 */
export async function adminSave(deps: DriveDeps, orgId: string, actorId: string, body: ProviderPolicyInput): Promise<AdminView & { removedConnections: number }> {
    const policy = await deps.getPolicy(orgId);
    const provider = body.provider;
    const before = policy.providers[provider];
    const locations = normaliseLocations(provider, body.locations, before, await deps.orgGroupIds(orgId));
    const nextProvider: ProviderPolicy = { enabled: body.enabled, allowOwnFolders: body.allowOwnFolders, ownAccess: body.ownAccess, locations };
    const next: DrivePolicy = { ...policy, providers: { ...policy.providers, [provider]: nextProvider } };
    const moved = locations.filter((l) => {
        const was = before.locations.find((b) => b.id === l.id);
        return !!was && !sameTarget(was.target, l.target);
    }).map((l) => l.id);
    const listed = new Set(locations.map((l) => l.id));
    const gone = Object.keys(await deps.store.countByLocation(orgId, provider)).filter((id) => !listed.has(id));
    const extra = { ...(gone.length ? { removedLocations: gone.length } : {}), ...(moved.length ? { movedLocations: moved.length } : {}) };
    const saved = await saveDrivePolicy(next, { orgId, actorId, provider, before, extra }, deps.policyDeps());
    const drop = [...new Set([...gone, ...moved])];
    const removedConnections = await deps.store.removeForLocations(orgId, provider, drop);
    await deps.previews.purgeLocations(orgId, provider, drop);
    return { ...(await viewOf(deps, orgId, saved)), removedConnections };
}

/**
 * The kill switch: the provider is switched off first (so nobody connects in between), then every connection of it in
 * the organisation is removed, with whatever the preview cache holds, and the removal is audited with its count.
 */
export async function adminDisconnectAll(deps: DriveDeps, orgId: string, actorId: string, provider: DriveProvider): Promise<AdminView & { removedConnections: number }> {
    const policy = await deps.getPolicy(orgId);
    const before = policy.providers[provider];
    const next: DrivePolicy = { ...policy, providers: { ...policy.providers, [provider]: { ...before, enabled: false } } };
    const saved = await saveDrivePolicy(next, { orgId, actorId, provider, before }, deps.policyDeps());
    const removedConnections = await deps.store.removeForOrgProvider(orgId, provider);
    await deps.previews.purgeOrgProvider(orgId, provider);
    await deps.policyDeps().logAccessAudit('drive.policy.disconnect_all', 'organization', orgId, actorId, null, { provider, removedConnections }, orgId);
    return { ...(await viewOf(deps, orgId, saved)), removedConnections };
}
