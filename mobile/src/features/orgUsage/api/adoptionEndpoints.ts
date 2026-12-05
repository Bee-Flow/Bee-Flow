/**
 * The Adoption report and the subscription it is priced in. Verified against:
 *   - server/routes/usageAdoption.js — GET /api/usage/adoption/{summary,areas,
 *     studio,groups,people}; `days` (a preset period goes as a day count so the
 *     server can read "signed in" and "dormant" from the last sign-in), `group`
 *     narrows within the organisation, `/people` pages by `cursor` and `limit`
 *     and names people only with `reveal=true` after an access-audit row (503
 *     `audit_unavailable` when it could not be written);
 *   - server/routes/subscriptions — GET /api/subscriptions/orgs/:orgId (the
 *     plan's currency, the monthly cost cap, the cost so far).
 */

import { ApiError, api } from '@/core/api/client';
import { field, pick, shapeOf } from '@/core/api/contract';

import {
    readAdoptionAreas,
    readAdoptionGroups,
    readAdoptionPeoplePage,
    readAdoptionStudio,
    readAdoptionSummary,
} from './adoptionReaders';
import type {
    AdoptionAreas,
    AdoptionGroups,
    AdoptionPeoplePage,
    AdoptionStudio,
    AdoptionSummary,
} from '../model/adoptionTypes';
import { USAGE_ALL_DAYS, deriveRangeParams, type RangePreset } from '../model/range';

const BASE = '/api/usage/adoption';
export const PEOPLE_PAGE = 200;

/** The query of every adoption read: the preset as a day count, plus the group. */
export function adoptionQuery(preset: RangePreset, group: string): Record<string, string | number> {
    const query: Record<string, string | number> = { days: deriveRangeParams(preset).days ?? USAGE_ALL_DAYS };
    if (group) query.group = group;
    return query;
}

/** A refused read is "nothing to show", as on the web: null, not an exception. */
async function readOrNull<T>(path: string, query: Record<string, string | number>, read: (raw: unknown) => T | null, signal?: AbortSignal): Promise<T | null> {
    try {
        return read(await api.get<unknown>(`${BASE}${path}`, { signal, query }));
    } catch (error) {
        if (error instanceof ApiError) return null;
        throw error;
    }
}

export const getAdoptionSummary = (preset: RangePreset, group: string, signal?: AbortSignal): Promise<AdoptionSummary | null> =>
    readOrNull('/summary', adoptionQuery(preset, group), readAdoptionSummary, signal);

export const getAdoptionAreas = (preset: RangePreset, group: string, signal?: AbortSignal): Promise<AdoptionAreas | null> =>
    readOrNull('/areas', adoptionQuery(preset, group), readAdoptionAreas, signal);

export const getAdoptionStudio = (preset: RangePreset, group: string, signal?: AbortSignal): Promise<AdoptionStudio | null> =>
    readOrNull('/studio', adoptionQuery(preset, group), readAdoptionStudio, signal);

export const getAdoptionGroups = (preset: RangePreset, group: string, signal?: AbortSignal): Promise<AdoptionGroups | null> =>
    readOrNull('/groups', adoptionQuery(preset, group), readAdoptionGroups, signal);

/** The reveal the audit log could not record: the server sends no rows at all. */
export class AdoptionAuditUnavailableError extends Error {
    readonly code = 'audit_unavailable';
}

export interface PeoplePageRequest {
    preset: RangePreset;
    group: string;
    reveal: boolean;
    cursor: number;
    signal?: AbortSignal;
}

export async function getAdoptionPeoplePage({ preset, group, reveal, cursor, signal }: PeoplePageRequest): Promise<AdoptionPeoplePage | null> {
    const query = { ...adoptionQuery(preset, group), limit: PEOPLE_PAGE, cursor, ...(reveal ? { reveal: 'true' } : {}) };
    try {
        return readAdoptionPeoplePage(await api.get<unknown>(`${BASE}/people`, { signal, query }));
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 503 && error.code === 'audit_unavailable') throw new AdoptionAuditUnavailableError('audit_unavailable');
        return null;
    }
}

/** The plan the cost is read against: its currency, monthly cap and cost so far. */
export interface SpendPlan {
    currency: string;
    maxCostPerMonth: number | null;
    usedCost: number;
}

const readPlan = shapeOf({
    billing: field.recordOrNull,
    effective_limits: field.recordOrNull,
    current_usage: field.recordOrNull,
});

export async function getSpendPlan(orgId: string, signal?: AbortSignal): Promise<SpendPlan | null> {
    try {
        const plan = readPlan(await api.get<unknown>(`/api/subscriptions/orgs/${encodeURIComponent(orgId)}`, { signal }));
        return {
            currency: field.str('EUR')(pick(plan.billing, 'plan_currency')),
            maxCostPerMonth: field.numOrNull(pick(plan.effective_limits, 'max_cost_per_month')),
            usedCost: field.num(0)(pick(plan.current_usage, 'cost')),
        };
    } catch (error) {
        if (error instanceof ApiError) return null;
        throw error;
    }
}
