/**
 * The wire shapes of GET /api/usage/adoption/* after the contract readers
 * (server/routes/usageAdoption.js; agent-hub adoption/adoption.types.ts).
 * `calls` is absent everywhere for a cloud caller who is not the platform
 * operator: that caller gets marked-up cost and no counts.
 */

import type { AdoptionPeoplePageOf, AdoptionPeopleViewOf, PersonStatus } from '../mirror/adoptionShared.types';

export type { AdoptionFoldedGroups as AdoptionFolded, AdoptionGroupRow, AdoptionGroups, GroupSource, PersonStatus } from '../mirror/adoptionShared.types';

export interface AdoptionSummary {
    members: {
        total: number;
        aiActive: number;
        seenOnly: number | null;
        dormant: number | null;
        never: number | null;
        newInPeriod: number;
        seatsMax: number | null;
    };
    makers: { total: number; newInPeriod: number };
    spend: { cost: number; calls: number | null; people: number; perActiveMember: number };
    /** 0..100 = aiActive / total. */
    adoptionRate: number;
    prev: { aiActive: number; adoptionRate: number; cost: number } | null;
    /** The period in days when it came from `days`; null for an absolute window. */
    days: number | null;
    partial: boolean;
}

export interface AdoptionAreaSource {
    source: string;
    calls: number | null;
    cost: number;
}

export interface AdoptionArea {
    area: string;
    calls: number | null;
    cost: number;
    people: number;
    sources: AdoptionAreaSource[];
}

export interface AdoptionWeek {
    week: string;
    complete: boolean;
    total: number;
    byArea: Record<string, number>;
}

export interface AdoptionAreas {
    areas: AdoptionArea[];
    weeks: AdoptionWeek[];
    partial: boolean;
}

export interface AdoptionKind {
    kind: string;
    total: number;
    published: number;
    makers: number;
    /** null: nothing records use of this kind yet ("no signal"). */
    usage: { events: number; people: number; label: string } | null;
    cost: number | null;
    deltaPct: number | null;
}

export interface AdoptionStudio {
    kinds: AdoptionKind[];
    partial: boolean;
}

export interface AdoptionPerson {
    /** The user id when revealed, else an opaque id that is unique in the answer. */
    id: string;
    /** `Member · K7Q2` unless the answer is revealed. */
    name: string;
    role: string;
    groups: string[];
    lastSeenAt: string | null;
    status: PersonStatus;
    calls: number | null;
    cost: number;
    areas: string[];
    built: Record<string, number>;
}

export type AdoptionPeoplePage = AdoptionPeoplePageOf<AdoptionPerson>;

/** Every loaded page of the people list, merged. */
export type AdoptionPeopleView = AdoptionPeopleViewOf<AdoptionPerson>;
