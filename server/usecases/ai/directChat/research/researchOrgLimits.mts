/**
 * The Investigate limits of one organisation: the instance's RESEARCH_* values (./researchLimits.mts), lowered where
 * an admin of the organisation chose so in the admin dashboard (routes/orgInvestigate.mts). The row itself is kept by
 * core/llm/researchOrgOverrides.mts.
 *
 * The environment is the INSTANCE: the default and the ceiling. An organisation may only:
 *
 *   - set a number at or below the instance value; 0 (unlimited) only where the instance itself is 0. A number above
 *     the ceiling is the ceiling, and "unlimited" under a ceiling is the instance value (nothing stored);
 *   - switch the gap check or the clarifying questions OFF; a switch the instance has off stays off;
 *   - pick the tier of a role among the tiers it has a model for (not Auto, not Investigate itself).
 *
 * Empty (absent, null) is the instance value. The clamp runs when a row is saved AND every time it is read, so a row
 * saved before the operator lowered a ceiling never exceeds it. The character caps and the per-call time-out stay
 * env-only: they are technical.
 *
 *   researchLimitsFor(orgId)        the limits of a chat turn or an app run (memoised row, never throws)
 *   orgResearchSettings(orgId)      the admin view: per field the org value, the instance value and the effective one
 *   saveOrgResearchSettings(...)    clamp, check the tiers (a 400 for one not configured), store, answer with the view
 */

import { createRequire } from 'node:module';
import { researchLimits, type ResearchLimits } from './researchLimits.mts';
import { canonicalTier } from './researchModels.mts';
import * as rows from '../../../../core/llm/researchOrgOverrides.mts';

const nodeRequire = createRequire(import.meta.url);

export const NUMBER_FIELDS = [
    'maxSteps', 'followUpSteps', 'parallel', 'workerRounds', 'callsPerRound',
    'maxMinutes', 'maxTokens', 'workerOutputTokens', 'concurrentPerUser', 'concurrentPerApp',
] as const;
export const SWITCH_FIELDS = ['review', 'clarify'] as const;
export const ROLE_FIELDS = ['planner', 'reviewer', 'lookup', 'analysis', 'writer', 'writerComplex', 'writerLight'] as const;

export type NumberField = typeof NUMBER_FIELDS[number];
export type SwitchField = typeof SWITCH_FIELDS[number];
export type RoleField = typeof ROLE_FIELDS[number];

/** The largest number a field takes (the token budget is the large one). */
export const MAX_ORG_NUMBER = 1_000_000_000;
const MAX_TIER_LENGTH = 80;
/** Tiers that are no role's model: the classifier's pick and Investigate itself. */
const NOT_A_ROLE_TIER: ReadonlySet<string> = new Set(['auto', 'swarm']);

export interface OrgOverrides {
    numbers: Partial<Record<NumberField, number>>;
    /** Only `false` is stored: an organisation can switch off, never on above the instance. */
    switches: Partial<Record<SwitchField, false>>;
    tiers: Partial<Record<RoleField, string>>;
}

export interface OrgSettingsInput {
    numbers?: Partial<Record<NumberField, number | null>>;
    switches?: Partial<Record<SwitchField, boolean | null>>;
    tiers?: Partial<Record<RoleField, string | null>>;
}

export interface FieldView<T> { org: T | null; instance: T; effective: T }
export interface TierOption { key: string; label: string | null }
export interface OrgResearchView {
    configured: boolean;
    numbers: Record<NumberField, FieldView<number>>;
    switches: Record<SwitchField, FieldView<boolean>>;
    tiers: Record<RoleField, FieldView<string>>;
    /** The tiers a role may use in this organisation, in the order of the tier picker. */
    tierOptions: TierOption[];
}

type TierMap = Record<string, unknown>;
export interface OrgLimitsDeps {
    store?: rows.ConfigStore;
    /** The organisation's tier map (core/llm/modelResolver getUserTierMap). */
    tierMap?: (orgId: string) => Promise<TierMap>;
}

/** An organisation's number against the instance's: at or below it, and 0 (unlimited) only under an unlimited one. */
export function clampToInstance(org: number | undefined, instance: number): number {
    if (org === undefined) return instance;
    if (instance === 0) return org;
    if (org === 0) return instance;
    return Math.min(org, instance);
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_ORG_NUMBER;
const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const tierText = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_TIER_LENGTH) : '');

/** A stored row (or nothing) as overrides: whatever is not a whole number, a literal false or a tier key is empty. */
export function normalizeOverrides(stored: unknown): OrgOverrides {
    const src = asObject(stored);
    const numbers = asObject(src.numbers);
    const switches = asObject(src.switches);
    const tiers = asObject(src.tiers);
    const out: OrgOverrides = { numbers: {}, switches: {}, tiers: {} };
    for (const f of NUMBER_FIELDS) if (isCount(numbers[f])) out.numbers[f] = numbers[f];
    for (const f of SWITCH_FIELDS) if (switches[f] === false) out.switches[f] = false;
    for (const f of ROLE_FIELDS) {
        const tier = tierText(tiers[f]);
        if (tier) out.tiers[f] = tier;
    }
    return out;
}

/** The instance limits with an organisation's overrides, clamped. */
export function applyOverrides(instance: ResearchLimits, o: OrgOverrides): ResearchLimits {
    const out: ResearchLimits = { ...instance, tiers: { ...instance.tiers } };
    for (const f of NUMBER_FIELDS) out[f] = clampToInstance(o.numbers[f], instance[f]);
    for (const f of SWITCH_FIELDS) out[f] = instance[f] && o.switches[f] !== false;
    for (const f of ROLE_FIELDS) out.tiers[f] = o.tiers[f] ?? instance.tiers[f];
    return out;
}

/** The limits of an Investigate turn or app run of this organisation (none: the instance's). Never throws. */
export async function researchLimitsFor(orgId: string | null | undefined, store?: Pick<rows.ConfigStore, 'getConfig'>): Promise<ResearchLimits> {
    const instance = researchLimits();
    if (!orgId) return instance;
    return applyOverrides(instance, normalizeOverrides(await rows.cachedResearchOverridesRow(orgId, store)));
}

/** The tiers a role may use: a model configured, not Auto or Investigate, the stored alias folded into the tier. */
export function tierOptionsOf(map: TierMap): TierOption[] {
    const seen = new Set<string>();
    const out: TierOption[] = [];
    for (const [rawKey, value] of Object.entries(map || {})) {
        const entry = asObject(value);
        if (typeof entry.modelId !== 'string' || !entry.modelId) continue;
        const key = canonicalTier(rawKey);
        if (NOT_A_ROLE_TIER.has(key) || seen.has(key)) continue;
        seen.add(key);
        const label = entry.custom === true && typeof entry.label === 'string' && entry.label ? entry.label : null;
        out.push({ key, label });
    }
    return out;
}

function refuseTier(role: string, tier: string): never {
    const { badRequest } = nodeRequire('../../../../core/http/errors') as { badRequest: (c: string, m: string) => Error };
    throw badRequest('research_tier_unknown', `The tier "${tier.slice(0, MAX_TIER_LENGTH)}" for ${role} has no model in this organisation. Pick one of its configured tiers, or leave it empty for the default.`);
}

/** What a save stores: the numbers clamped to the instance, only an off switch, only a configured tier (else a 400). */
export function prepareOverrides(input: OrgSettingsInput, instance: ResearchLimits, tierKeys: ReadonlySet<string>): OrgOverrides {
    const out: OrgOverrides = { numbers: {}, switches: {}, tiers: {} };
    for (const f of NUMBER_FIELDS) {
        const v = input.numbers?.[f];
        if (v === null || v === undefined) continue;
        // "Unlimited" under a ceiling follows the instance: nothing to store.
        if (v === 0 && instance[f] !== 0) continue;
        out.numbers[f] = clampToInstance(v, instance[f]);
    }
    for (const f of SWITCH_FIELDS) if (input.switches?.[f] === false) out.switches[f] = false;
    for (const f of ROLE_FIELDS) {
        const raw = tierText(input.tiers?.[f]);
        if (!raw) continue;
        const tier = canonicalTier(raw);
        if (!tierKeys.has(tier)) refuseTier(f, raw);
        out.tiers[f] = tier;
    }
    return out;
}

function defaultTierMap(orgId: string): Promise<TierMap> {
    const { getUserTierMap } = nodeRequire('../../../../core/llm/modelResolver') as { getUserTierMap: (a: { userOrgId: string | null }) => Promise<TierMap | null> };
    return getUserTierMap({ userOrgId: orgId }).then((m) => m || {});
}

function viewOf(stored: unknown, instance: ResearchLimits, tierOptions: TierOption[]): OrgResearchView {
    const o = normalizeOverrides(stored);
    const effective = applyOverrides(instance, o);
    const numbers = {} as Record<NumberField, FieldView<number>>;
    const switches = {} as Record<SwitchField, FieldView<boolean>>;
    const tiers = {} as Record<RoleField, FieldView<string>>;
    for (const f of NUMBER_FIELDS) {
        const v = o.numbers[f];
        const org = v === undefined || (v === 0 && instance[f] !== 0) ? null : clampToInstance(v, instance[f]);
        numbers[f] = { org, instance: instance[f], effective: effective[f] };
    }
    for (const f of SWITCH_FIELDS) switches[f] = { org: o.switches[f] ?? null, instance: instance[f], effective: effective[f] };
    for (const f of ROLE_FIELDS) tiers[f] = { org: o.tiers[f] ?? null, instance: instance.tiers[f], effective: effective.tiers[f] };
    return { configured: stored !== null && stored !== undefined, numbers, switches, tiers, tierOptions };
}

/** The admin view of an organisation's Investigate limits, read fresh (throws when the store does). */
export async function orgResearchSettings(orgId: string, deps: OrgLimitsDeps = {}): Promise<OrgResearchView> {
    const stored = await rows.readResearchOverridesRow(orgId, deps.store);
    const options = tierOptionsOf(await (deps.tierMap ?? defaultTierMap)(orgId));
    return viewOf(stored, researchLimits(), options);
}

/** Save an organisation's limits (the caller checked the person is its admin); an empty input resets to the instance. */
export async function saveOrgResearchSettings(orgId: string, input: OrgSettingsInput, updatedBy: string | null, deps: OrgLimitsDeps = {}): Promise<OrgResearchView> {
    const instance = researchLimits();
    const options = tierOptionsOf(await (deps.tierMap ?? defaultTierMap)(orgId));
    const overrides = prepareOverrides(input, instance, new Set(options.map((t) => t.key)));
    await rows.saveResearchOverridesRow(orgId, { ...overrides }, updatedBy, deps.store);
    return viewOf(overrides, instance, options);
}
