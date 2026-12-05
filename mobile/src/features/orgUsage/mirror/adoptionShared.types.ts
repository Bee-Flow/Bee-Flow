/**
 * The adoption shapes the web and the phone read the same way. Types only, so
 * the phone mirrors the file.
 */

export type GroupSource = 'entra' | 'nextcloud' | 'local';

export interface AdoptionGroupRow {
    id: string;
    name: string;
    source: GroupSource;
    members: number;
    aiActive: number;
    adoptionRate: number;
    makers: number;
    cost: number;
    topArea: string | null;
}

/** The small groups merged into one row; the figures are null when the merged set is itself under five people. */
export interface AdoptionFoldedGroups {
    count: number;
    members: number;
    aiActive: number | null;
    adoptionRate: number | null;
    makers: number | null;
    cost: number | null;
    topArea: string | null;
}

export interface AdoptionGroups {
    groups: AdoptionGroupRow[];
    /** The groups with fewer than five members, merged into one row. */
    folded: AdoptionFoldedGroups | null;
    partial: boolean;
}

export type PersonStatus = 'ai_active' | 'seen_only' | 'dormant' | 'never' | 'unknown';

/** One page of the people list; `P` is the person row the reader produces. */
export interface AdoptionPeoplePageOf<P> {
    reveal: boolean;
    auditRecorded: boolean;
    people: P[];
    total: number;
    nextCursor: number | null;
}

/** The view of the people list the table renders: every loaded page merged. */
export interface AdoptionPeopleViewOf<P> {
    reveal: boolean;
    auditRecorded: boolean;
    people: P[];
    total: number;
}
