/**
 * An organisation's Cowork policy, set by its administrators (routes/coworkPolicyRoutes.js):
 *
 *   ceiling         the most independent level any of its coworks may run at (core/cowork/plan/planIndependence.mts);
 *                   a run above it runs at the ceiling, a level above it cannot be chosen;
 *   readOnly        every cowork of the organisation is read-only: nothing runs, nothing is created or changed;
 *   unattendedApps  the apps a cowork may use while nobody watches (null: every app). A plan that uses another app is
 *                   not approved, and an approved one that does no longer runs; a prompt or agent run is not offered
 *                   the tools of another app (core/cowork/runApps.mts).
 *   monthlyBudget   what all coworks of the organisation may spend on AI in a calendar month, in euros (null: no
 *                   limit). At it, runs do not start until the next month (core/cowork/orgBudget.mts).
 *   habitsAllowed   whether people may switch on "it notices what you repeat" for themselves
 *                   (core/cowork/habits/habitSignals.mts); true unless an administrator switched it off.
 *   autoFix         whether Cowork may fix a plan's broken reference between its own steps by itself, approved as a
 *                   new version that its owner undoes in one click (core/cowork/repairs/autoResolve.mts, decision
 *                   0050); true unless an administrator switched it off. Read-only Cowork never fixes anything.
 *   orbDefault      the initial appearance of Bee for members who follow the organisation's choice.
 *
 * Stored under `org_cowork_policy_<orgId>` in configStore; nothing stored is the open policy. Reading fails CLOSED:
 * a policy that cannot be read is the strictest one (read-only), so an administrator's switch never stops counting
 * because the store had a bad moment. A person without an organisation has the open policy.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type ConfigStore = { getConfig: (key: string) => Promise<unknown>; setConfig: (key: string, value: unknown) => Promise<unknown> };
const configStore = (): ConfigStore => nodeRequire('../../stores/configStore.js') as ConfigStore;

export type Level = 'asks_everything' | 'asks_before_sending' | 'on_its_own';
const ORDER: readonly Level[] = Object.freeze(['asks_everything', 'asks_before_sending', 'on_its_own']);

export const COWORK_ORBS = ['auto', 'large', 'compact', 'off'] as const;
export const orbSizeOf = (value: unknown) => COWORK_ORBS.find(size => size === value);

export interface CoworkPolicy {
    ceiling: Level;
    readOnly: boolean;
    unattendedApps: string[] | null;
    monthlyBudget: number | null;
    habitsAllowed: boolean;
    /** Absent in a policy built by hand is "on", as nothing stored is. */
    autoFix?: boolean;
    /** Unset means adaptive. No effect on what a run may do. */
    orbDefault?: typeof COWORK_ORBS[number];
    /** The policy could not be read: it is the strictest one, and says so. */
    unreadable?: boolean;
}

export const OPEN_POLICY: Readonly<CoworkPolicy> = Object.freeze({ ceiling: 'on_its_own', readOnly: false, unattendedApps: null, monthlyBudget: null, habitsAllowed: true, autoFix: true });
const STRICTEST: Readonly<CoworkPolicy> = Object.freeze({ ceiling: 'asks_everything', readOnly: true, unattendedApps: [], monthlyBudget: null, habitsAllowed: false, autoFix: false, unreadable: true });

const keyOf = (orgId: string): string => `org_cowork_policy_${orgId}`;
const isLevel = (v: unknown): v is Level => typeof v === 'string' && (ORDER as readonly string[]).includes(v);

/** A budget in euros: a positive amount up to ten million, rounded to cents; anything else is no limit. */
const budgetOf = (v: unknown): number | null =>
    (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 10_000_000 ? Math.round(v * 100) / 100 : null);

/** A stored blob (or nothing) as a policy; what is not understood is the open value of that field. */
export function normalizePolicy(stored: unknown): CoworkPolicy {
    const s = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {};
    const apps = Array.isArray(s.unattendedApps)
        ? [...new Set(s.unattendedApps.filter((a): a is string => typeof a === 'string' && a.trim() !== '').map((a) => a.trim()))].sort()
        : null;
    const orbDefault = orbSizeOf(s.orbDefault);
    return {
        ceiling: isLevel(s.ceiling) ? s.ceiling : 'on_its_own', readOnly: s.readOnly === true, unattendedApps: apps,
        monthlyBudget: budgetOf(s.monthlyBudget), habitsAllowed: s.habitsAllowed !== false, autoFix: s.autoFix !== false,
        ...(orbDefault ? { orbDefault } : {}),
    };
}

/** The level a run uses under a ceiling: the lower of the two. */
export function capLevel(level: Level, ceiling: Level): Level {
    return ORDER.indexOf(level) <= ORDER.indexOf(ceiling) ? level : ceiling;
}

/** Is `level` above the ceiling? */
export const aboveCeiling = (level: Level, ceiling: Level): boolean => ORDER.indexOf(level) > ORDER.indexOf(ceiling);

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; policy: CoworkPolicy }>();

/** The policy of an organisation; the open one without an organisation. Never throws. */
export async function resolveCoworkPolicy(orgId: string | null | undefined, store: ConfigStore = configStore()): Promise<CoworkPolicy> {
    if (!orgId) return { ...OPEN_POLICY };
    const hit = cache.get(orgId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.policy;
    let policy: CoworkPolicy;
    try {
        policy = normalizePolicy(await store.getConfig(keyOf(orgId)));
    } catch {
        return { ...STRICTEST };
    }
    cache.set(orgId, { at: Date.now(), policy });
    return policy;
}

/** Change some fields of an organisation's policy; answers the policy as stored. */
export async function setCoworkPolicy(orgId: string, patch: Partial<CoworkPolicy>, store: ConfigStore = configStore()): Promise<CoworkPolicy> {
    const current = normalizePolicy(await store.getConfig(keyOf(orgId)));
    const next = normalizePolicy({ ...current, ...patch });
    await store.setConfig(keyOf(orgId), next);
    cache.delete(orgId);
    return next;
}

/** The policy of the organisation an owner belongs to. A user that cannot be read has the strictest policy. */
export async function policyOfOwner(userId: string, deps: { getUser?: (id: string) => Promise<{ organizationId?: string | null } | null>; resolve?: typeof resolveCoworkPolicy } = {}): Promise<CoworkPolicy> {
    const getUser = deps.getUser ?? ((id: string) => (nodeRequire('../../stores/userStore.js') as { getUser: (id: string) => Promise<{ organizationId?: string | null } | null> }).getUser(id));
    let orgId: string | null;
    try {
        orgId = (await getUser(userId))?.organizationId ?? null;
    } catch {
        return { ...STRICTEST };
    }
    return (deps.resolve ?? resolveCoworkPolicy)(orgId);
}

/** Why the policy stops a run of this owner, or null. */
export function runRefusalOf(policy: CoworkPolicy): string | null {
    if (policy.unreadable) return 'The organisation\'s Cowork policy could not be read, so this run did not start.';
    if (policy.readOnly) return 'Your organisation has made Cowork read-only: nothing runs or changes until an administrator switches that off.';
    return null;
}

/** The apps of a plan that may not run unattended under this policy. */
export function appsNotAllowed(apps: readonly string[], policy: CoworkPolicy): string[] {
    if (policy.unattendedApps === null) return [];
    const allowed = new Set(policy.unattendedApps);
    return [...new Set(apps)].filter((a) => !allowed.has(a));
}

/** Tests: forget what was read. */
export function _clearCoworkPolicyCache(): void {
    cache.clear();
}
