/**
 * Contract readers for GET /api/usage/adoption/*. The wire shapes are the
 * server's (usageAdoptionShape.js) as agent-hub adoption.types.ts types them;
 * a count the server withheld (cloud customer view, or a period that is not
 * relative) reads as null, never as 0.
 */

import { field, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type {
    AdoptionAreas,
    AdoptionFolded,
    AdoptionGroups,
    AdoptionKind,
    AdoptionPeoplePage,
    AdoptionStudio,
    AdoptionSummary,
    GroupSource,
    PersonStatus,
} from '../model/adoptionTypes';

const STATUSES = ['ai_active', 'seen_only', 'dormant', 'never', 'unknown'] as const satisfies readonly PersonStatus[];
const SOURCES = ['entra', 'nextcloud', 'local'] as const satisfies readonly GroupSource[];

const readMembers = shapeOf({
    total: field.num(0),
    aiActive: field.num(0),
    seenOnly: field.numOrNull,
    dormant: field.numOrNull,
    never: field.numOrNull,
    newInPeriod: field.num(0),
    seats: field.recordOrNull,
});
const readTotals = shapeOf({ total: field.num(0), newInPeriod: field.num(0) });
const readSpend = shapeOf({ cost: field.num(0), calls: field.numOrNull, people: field.num(0), perActiveMember: field.num(0) });
const readPrev = shapeOf({ aiActive: field.num(0), adoptionRate: field.num(0), cost: field.num(0) });
const readSummaryFields = shapeOf({
    members: field.raw,
    makers: field.raw,
    spend: field.raw,
    adoptionRate: field.num(0),
    prev: field.recordOrNull,
    range: field.recordOrNull,
    partial: field.bool(false),
});

export function readAdoptionSummary(raw: unknown): AdoptionSummary | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const s = readSummaryFields(raw);
    const members = readMembers(s.members);
    return {
        members: {
            total: members.total,
            aiActive: members.aiActive,
            seenOnly: members.seenOnly,
            dormant: members.dormant,
            never: members.never,
            newInPeriod: members.newInPeriod,
            seatsMax: field.numOrNull(pick(members.seats, 'max')),
        },
        makers: readTotals(s.makers),
        spend: readSpend(s.spend),
        adoptionRate: s.adoptionRate,
        prev: s.prev ? readPrev(s.prev) : null,
        days: field.numOrNull(pick(s.range, 'days')),
        partial: s.partial,
    };
}

const readSources = shapeListOf({ source: field.str(''), calls: field.numOrNull, cost: field.num(0) });
const readAreaRows = shapeListOf({
    area: field.str('other'),
    calls: field.numOrNull,
    cost: field.num(0),
    people: field.num(0),
    sources: field.raw,
});
const readWeekRows = shapeListOf({ week: field.str(''), complete: field.bool(true), total: field.num(0), byArea: field.recordOrNull });

function numberMap(raw: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (raw === null || typeof raw !== 'object') return out;
    for (const [key, value] of Object.entries(raw)) {
        const n = field.numOrNull(value);
        if (n !== null) out[key] = n;
    }
    return out;
}

export function readAdoptionAreas(raw: unknown): AdoptionAreas | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
        areas: readAreaRows(pick(raw, 'areas')).map((a) => ({ ...a, sources: readSources(a.sources) })),
        weeks: readWeekRows(pick(pick(raw, 'timeline'), 'weeks')).map((w) => ({ ...w, byArea: numberMap(w.byArea) })),
        partial: field.bool(false)(pick(raw, 'partial')),
    };
}

const readKindRows = shapeListOf({
    kind: field.str(''),
    total: field.num(0),
    published: field.num(0),
    makers: field.num(0),
    usage: field.recordOrNull,
    cost: field.numOrNull,
    deltaPct: field.numOrNull,
});
const readUsage = shapeOf({ events: field.num(0), people: field.num(0), label: field.str('') });

export function readAdoptionStudio(raw: unknown): AdoptionStudio | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const kinds: AdoptionKind[] = readKindRows(pick(raw, 'kinds')).map((k) => ({
        ...k,
        usage: k.usage ? readUsage(k.usage) : null,
    }));
    return { kinds, partial: field.bool(false)(pick(raw, 'partial')) };
}

const readGroupRows = shapeListOf({
    id: field.str(''),
    name: field.str(''),
    source: field.oneOf(SOURCES, 'local'),
    members: field.num(0),
    aiActive: field.num(0),
    adoptionRate: field.num(0),
    makers: field.num(0),
    cost: field.num(0),
    topArea: field.strOrNull,
});
const readFolded = shapeOf({
    count: field.num(0),
    members: field.num(0),
    aiActive: field.numOrNull,
    adoptionRate: field.numOrNull,
    makers: field.numOrNull,
    cost: field.numOrNull,
    topArea: field.strOrNull,
});

export function readAdoptionGroups(raw: unknown): AdoptionGroups | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const folded = field.recordOrNull(pick(raw, 'folded'));
    const foldedRow: AdoptionFolded | null = folded ? readFolded(folded) : null;
    return {
        groups: readGroupRows(pick(raw, 'groups')),
        folded: foldedRow,
        partial: field.bool(false)(pick(raw, 'partial')),
    };
}

const readPersonRows = shapeListOf({
    id: field.str(''),
    name: field.str(''),
    role: field.str(''),
    groups: field.strArray,
    lastSeenAt: field.strOrNull,
    status: field.oneOf(STATUSES, 'unknown'),
    calls: field.numOrNull,
    cost: field.num(0),
    areas: field.strArray,
    built: field.recordOrNull,
});

export function readAdoptionPeoplePage(raw: unknown): AdoptionPeoplePage | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
        reveal: field.bool(false)(pick(raw, 'reveal')),
        // A missing flag is "not recorded": names never show without a recorded audit.
        auditRecorded: field.bool(false)(pick(raw, 'auditRecorded')),
        people: readPersonRows(pick(raw, 'people')).map((p, i) => ({ ...p, id: p.id || `p${i}`, built: numberMap(p.built) })),
        total: field.num(0)(pick(raw, 'total')),
        nextCursor: field.numOrNull(pick(raw, 'nextCursor')),
    };
}
