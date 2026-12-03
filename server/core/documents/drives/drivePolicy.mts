/**
 * The organisation's policy for the live folder view of Documents: which Nextcloud and OneDrive folders may appear,
 * decided by the organisation's administrator. Off by default; nothing appears until an administrator switches a
 * provider on AND a person connects a folder inside what the policy allows.
 *
 * Per provider (nextcloud, onedrive; sharepoint is reserved and refused):
 *   enabled          the provider's folders may be used at all (off hides every connection of that provider)
 *   allowOwnFolders  people may connect folders of their own drive (Nextcloud: own files and shares with them;
 *                    OneDrive: own drive and items shared with them). Group folders and external storage on
 *                    Nextcloud are shared locations, never "own".
 *   ownAccess        the most an own folder may be: read | read_write (this branch only reads)
 *   locations        the allow-list of shared locations: { id, label, access, audience, target }, where the target is
 *                    a Nextcloud path as members see it, or a OneDrive drive id plus folder item id, and the audience
 *                    is everyone in the organisation or chosen groups of it.
 *
 * Stored encrypted under `org_<orgId>_drive_policy` (configStore secret, so it goes with the organisation in the
 * `org_<orgId>_%` sweep of stores/user/organizations.js). A missing document is "everything off". A stored document
 * that cannot be read or parsed THROWS: a policy that fails to load must never read as "allowed".
 *
 * Every change writes an access-audit row (drive.policy.update / drive.policy.disconnect_all) with the provider,
 * the switches and each location's id, access and audience size: never a label, a path or a drive id.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { DriveAccess, DriveProvider } from '../../../stores/driveConnections.mts';

const nodeRequire = createRequire(import.meta.url);
const { z, onUnknownKeys } = nodeRequire('../../../utils/zod.js') as {
    z: typeof import('zod').z;
    onUnknownKeys: (message: string, otherwise?: (iss: unknown) => string | undefined) => (iss: { code: string }) => string | undefined;
};
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../../../telemetry/log.js') as { error: (msg: string) => void };

export type { DriveAccess, DriveProvider };
export const DRIVE_PROVIDERS: readonly DriveProvider[] = Object.freeze(['nextcloud', 'onedrive']);

/** Shared locations per provider. */
export const MAX_LOCATIONS = 200;
/** Groups per location audience. */
export const MAX_AUDIENCE_GROUPS = 100;
export const MAX_LABEL = 120;
/** Longest provider id (a OneDrive drive or item id) or Nextcloud path. */
export const MAX_ID = 500;

export interface Audience { mode: 'everyone' | 'groups'; groupIds: string[] }
export interface LocationTarget { path?: string; driveId?: string; itemId?: string }
export interface DriveLocation { id: string; label: string; access: DriveAccess; audience: Audience; target: LocationTarget }
export interface ProviderPolicy { enabled: boolean; allowOwnFolders: boolean; ownAccess: DriveAccess; locations: DriveLocation[] }
export interface DrivePolicy {
    providers: Record<DriveProvider, ProviderPolicy>;
    updatedAt: string | null;
    updatedBy: string | null;
}

export const OFF: Readonly<ProviderPolicy> = Object.freeze({ enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: Object.freeze([]) as unknown as DriveLocation[] });

function offPolicy(): DrivePolicy {
    return { providers: { nextcloud: structuredClone(OFF) as ProviderPolicy, onedrive: structuredClone(OFF) as ProviderPolicy }, updatedAt: null, updatedBy: null };
}

// ─── Request shape (PUT /api/org/drive-policy) ───────────────────────────

const ACCESS_TEXT = 'access is "read" or "read_write".';
const access = () => z.enum(['read', 'read_write'], { error: () => ACCESS_TEXT });

const AudienceSchema = z.object({
    mode: z.enum(['everyone', 'groups'], { error: () => 'audience.mode is "everyone" or "groups".' }),
    groupIds: z.array(z.string().trim().min(1).max(200), { error: () => 'audience.groupIds is a list of group ids.' })
        .max(MAX_AUDIENCE_GROUPS, `A location can name at most ${MAX_AUDIENCE_GROUPS} groups.`).default([]),
}, { error: onUnknownKeys('audience takes only mode and groupIds.') }).strict();

const LocationSchema = z.object({
    id: z.string().trim().min(1).max(80).optional(),
    label: z.string({ error: 'A shared location needs a label.' }).trim().min(1, 'A shared location needs a label.').max(MAX_LABEL, `A label is at most ${MAX_LABEL} characters.`),
    access: access().default('read'),
    audience: AudienceSchema.prefault({ mode: 'everyone' }),
    path: z.string().max(MAX_ID).optional(),
    driveId: z.string().max(MAX_ID).optional(),
    itemId: z.string().max(MAX_ID).optional(),
}, { error: onUnknownKeys('A shared location takes only id, label, access, audience, path, driveId and itemId.') }).strict();

export const ProviderPolicyBody = z.object({
    provider: z.enum(['nextcloud', 'onedrive'], { error: () => 'provider is "nextcloud" or "onedrive" (SharePoint is not available yet).' }),
    enabled: z.boolean({ error: 'enabled is true or false.' }),
    allowOwnFolders: z.boolean({ error: 'allowOwnFolders is true or false.' }).default(false),
    ownAccess: access().default('read'),
    locations: z.array(LocationSchema, { error: () => 'locations is a list.' }).max(MAX_LOCATIONS, `At most ${MAX_LOCATIONS} shared locations per provider.`).default([]),
}, { error: onUnknownKeys('The drive policy takes only provider, enabled, allowOwnFolders, ownAccess and locations.') }).strict();

export type ProviderPolicyInput = import('zod').infer<typeof ProviderPolicyBody>;

// ─── Validation helpers (plain string checks: request text is never matched with a regular expression) ──

/** An opaque provider id (a OneDrive drive or item id): letters, digits and ! . _ - only, bounded. */
const ID_PUNCTUATION = new Set(['!', '.', '_', '-']);

function isIdChar(ch: string): boolean {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ID_PUNCTUATION.has(ch);
}

export function isOpaqueId(value: unknown): value is string {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID) return false;
    for (const ch of value) if (!isIdChar(ch)) return false;
    return value !== '.' && value !== '..';
}

/**
 * A Nextcloud folder path: rooted, single slashes, no trailing slash, no `.` or `..` segment, no backslash or control
 * character, bounded. null for anything unusable.
 */
export function normaliseNcPath(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_ID) return null;
    for (const ch of trimmed) {
        if (ch === '\\' || ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) return null;
    }
    const segments = trimmed.split('/').filter((s) => s.length > 0);
    if (segments.some((s) => s === '.' || s === '..')) return null;
    return segments.length ? `/${segments.join('/')}` : '/';
}

/** Is `path` the folder `root` or below it? (Both normalised.) */
export function ncPathInside(root: string, path: string): boolean {
    if (root === '/') return path.startsWith('/');
    return path === root || path.startsWith(`${root}/`);
}

// ─── Storage ─────────────────────────────────────────────────────────────

export interface PolicyDeps {
    configStore: { getSecret: (key: string) => Promise<unknown>; setSecret: (key: string, value: string, audit?: Record<string, unknown>) => Promise<unknown> };
    logAccessAudit: (action: string, targetType: string, targetId: string, changedBy: string, oldValues: unknown, newValues: unknown, orgId: string) => Promise<unknown>;
}

function realDeps(): PolicyDeps {
    const userStore = nodeRequire('../../../stores/userStore.js') as { logAccessAudit: PolicyDeps['logAccessAudit'] };
    return {
        configStore: nodeRequire('../../../stores/configStore.js') as PolicyDeps['configStore'],
        logAccessAudit: (...a) => userStore.logAccessAudit(...a),
    };
}

export const storageKey = (orgId: string): string => `org_${orgId}_drive_policy`;

function parseStored(raw: unknown): DrivePolicy {
    const doc = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<DrivePolicy> | null;
    const out = offPolicy();
    if (!doc || typeof doc !== 'object' || !doc.providers || typeof doc.providers !== 'object') throw new Error('not a drive policy');
    for (const p of DRIVE_PROVIDERS) {
        const pp = (doc.providers as Record<string, Partial<ProviderPolicy> | undefined>)[p];
        if (!pp) continue;
        out.providers[p] = {
            enabled: pp.enabled === true,
            allowOwnFolders: pp.allowOwnFolders === true,
            ownAccess: pp.ownAccess === 'read_write' ? 'read_write' : 'read',
            locations: Array.isArray(pp.locations) ? pp.locations.filter((l) => l && typeof l.id === 'string').map((l) => ({
                id: l.id,
                label: String(l.label || ''),
                access: l.access === 'read_write' ? 'read_write' : 'read',
                audience: l.audience && l.audience.mode === 'groups'
                    ? { mode: 'groups', groupIds: Array.isArray(l.audience.groupIds) ? l.audience.groupIds.map(String) : [] }
                    : { mode: 'everyone', groupIds: [] },
                target: { ...(l.target || {}) },
            })) : [],
        };
    }
    out.updatedAt = typeof doc.updatedAt === 'string' ? doc.updatedAt : null;
    out.updatedBy = typeof doc.updatedBy === 'string' ? doc.updatedBy : null;
    return out;
}

/** The organisation's policy, or everything off. Throws when a stored document cannot be read. */
export async function getDrivePolicy(orgId: string, deps: PolicyDeps = realDeps()): Promise<DrivePolicy> {
    const raw = await deps.configStore.getSecret(storageKey(orgId));
    if (!raw) return offPolicy();
    try {
        return parseStored(raw);
    } catch (err) {
        log.error(`[DrivePolicy] the stored policy of org ${orgId} could not be read: ${(err as Error).message}`);
        throw new HttpError(503, 'drive_policy_unreadable', 'The folder policy of this organisation could not be read. Try again in a moment.');
    }
}

/**
 * What an audit row says about a provider's policy: switches, and per location id, access and audience size. Never a
 * label or a path: a folder name often holds a client's name, and the audit log is not encrypted (the policy is).
 */
export function auditSummary(pp: ProviderPolicy): Record<string, unknown> {
    return {
        enabled: pp.enabled,
        allowOwnFolders: pp.allowOwnFolders,
        ownAccess: pp.ownAccess,
        locations: pp.locations.map((l) => ({ id: l.id, access: l.access, audience: l.audience.mode, groups: l.audience.groupIds.length })),
    };
}

type LocationInput = ProviderPolicyInput['locations'][number];

/** A location's target for its provider: a Nextcloud folder path, or a OneDrive drive and item id. Throws a 400. */
function locationTarget(provider: DriveProvider, l: LocationInput, where: string): LocationTarget {
    if (provider === 'nextcloud') {
        if (l.driveId !== undefined || l.itemId !== undefined) throw new HttpError(400, 'drive_location_invalid', `${where}: a Nextcloud location takes a path, not a drive or item id.`);
        const path = normaliseNcPath(l.path);
        if (!path || path === '/') throw new HttpError(400, 'drive_location_invalid', `${where} needs the path of a folder inside Nextcloud, as members see it (for example "/Team Finance").`);
        return { path };
    }
    if (l.path !== undefined) throw new HttpError(400, 'drive_location_invalid', `${where}: a OneDrive location takes a driveId and an itemId, not a path.`);
    if (!isOpaqueId(l.driveId) || !isOpaqueId(l.itemId)) throw new HttpError(400, 'drive_location_invalid', `${where} needs the driveId and itemId of a OneDrive folder.`);
    return { driveId: l.driveId, itemId: l.itemId };
}

/** A location's audience: everyone, or at least one group, every one of them a group of the organisation. */
function locationAudience(l: LocationInput, where: string, orgGroupIds: ReadonlySet<string>): Audience {
    if (l.audience.mode !== 'groups') return { mode: 'everyone', groupIds: [] };
    const groupIds = [...new Set(l.audience.groupIds)];
    if (groupIds.length === 0) throw new HttpError(400, 'drive_location_invalid', `${where}: choose at least one group, or make it available to everyone.`);
    if (groupIds.some((g) => !orgGroupIds.has(g))) throw new HttpError(400, 'drive_location_invalid', `${where} names a group that is not a group of this organisation.`);
    return { mode: 'groups', groupIds };
}

/**
 * Turn a validated request into the stored locations: ids kept for known locations, new ones minted, each target
 * checked for its provider, groups checked against the organisation's own. Throws a 400 on the first problem.
 */
export function normaliseLocations(
    provider: DriveProvider,
    input: ProviderPolicyInput['locations'],
    current: ProviderPolicy,
    orgGroupIds: ReadonlySet<string>,
): DriveLocation[] {
    const known = new Set(current.locations.map((l) => l.id));
    const seenTargets = new Set<string>();
    return input.map((l, i) => {
        const where = `Shared location ${i + 1} ("${l.label.slice(0, 40)}")`;
        if (l.id && !known.has(l.id)) throw new HttpError(400, 'drive_location_unknown', `${where} names an id this organisation does not have. Leave id out for a new location.`);
        const target = locationTarget(provider, l, where);
        const key = target.path ?? `${target.driveId}|${target.itemId}`;
        if (seenTargets.has(key)) throw new HttpError(400, 'drive_location_duplicate', `${where} is listed twice.`);
        seenTargets.add(key);
        return { id: l.id || `loc_${randomUUID()}`, label: l.label, access: l.access, audience: locationAudience(l, where, orgGroupIds), target };
    });
}

export interface PolicyChange {
    orgId: string;
    actorId: string;
    provider: DriveProvider;
    /** The provider's policy before the change, for the audit row. */
    before: ProviderPolicy;
    action?: string;
    extra?: Record<string, unknown>;
}

/** Store the policy and write its audit row. */
export async function saveDrivePolicy(policy: DrivePolicy, change: PolicyChange, deps: PolicyDeps = realDeps()): Promise<DrivePolicy> {
    const { orgId, actorId, provider, before, action = 'drive.policy.update', extra = {} } = change;
    const doc: DrivePolicy = { ...policy, updatedAt: new Date().toISOString(), updatedBy: actorId };
    await deps.configStore.setSecret(storageKey(orgId), JSON.stringify(doc), { orgId, userId: actorId, integration: 'drive_policy' });
    await deps.logAccessAudit(action, 'organization', orgId, actorId, { provider, ...auditSummary(before) }, { provider, ...auditSummary(doc.providers[provider]), ...extra }, orgId);
    return doc;
}

// ─── Reading the policy for one person (pure) ────────────────────────────

/** The shared locations this person may see: everyone's, plus those of a group they are in. */
export function visibleLocations(pp: ProviderPolicy, groupIds: ReadonlySet<string>): DriveLocation[] {
    if (!pp.enabled) return [];
    return pp.locations.filter((l) => l.audience.mode === 'everyone' || l.audience.groupIds.some((g) => groupIds.has(g)));
}

export type ConnectionStatus = 'ok' | 'provider_off' | 'own_not_allowed' | 'location_removed' | 'not_in_audience';

/** May this connection be used now, under the current policy? */
export function connectionStatus(
    conn: { kind: 'own' | 'location'; locationId: string | null },
    pp: ProviderPolicy,
    groupIds: ReadonlySet<string>,
): ConnectionStatus {
    if (!pp.enabled) return 'provider_off';
    if (conn.kind === 'own') return pp.allowOwnFolders ? 'ok' : 'own_not_allowed';
    const loc = pp.locations.find((l) => l.id === conn.locationId);
    if (!loc) return 'location_removed';
    return visibleLocations(pp, groupIds).some((l) => l.id === loc.id) ? 'ok' : 'not_in_audience';
}

/** The most a connection may be under the policy. */
export function maxAccessOf(conn: { kind: 'own' | 'location'; locationId: string | null }, pp: ProviderPolicy): DriveAccess {
    if (conn.kind === 'own') return pp.ownAccess;
    return pp.locations.find((l) => l.id === conn.locationId)?.access ?? 'read';
}

/** A requested access clamped to the policy's maximum. */
export function clampAccess(requested: DriveAccess | undefined, max: DriveAccess): DriveAccess {
    return requested === 'read_write' && max === 'read_write' ? 'read_write' : 'read';
}
