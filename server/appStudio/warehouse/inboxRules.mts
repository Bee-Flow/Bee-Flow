/**
 * The pure rules of a push source's inbox (inbox.mts): what a delivery may hold, what is kept of an
 * event, and how a version reads. Nothing here imports the stores.
 *
 * A DELIVERY is one JSON body: one event (an object), a list of events, or `{ "events": [...] }`,
 * at most STUDIO_WH_INBOX_MAX_EVENTS events (default 1000; 0 = unlimited). An EVENT is a flat object
 * of the columns of the source's raw table. Only those columns are kept (the allow-list is the
 * raw table's fields, never the keys of the event), so a sender cannot store what the table does
 * not hold, and an event without its key or its version is refused as a whole: a delivery is
 * accepted whole or not at all.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type VersionRule = { field: string; kind: string };

/** The version rule of a push source's load block, or null for a source that does not push. */
export function versionKindOf(load: Obj): VersionRule | null {
    if (load.strategy !== 'push' || !isObject(load.version)) return null;
    const { field, kind } = load.version;
    return typeof field === 'string' && typeof kind === 'string' ? { field, kind } : null;
}

/**
 * A version as the text the table keeps: a number as its digits, a time as an ISO text, any other
 * as it came. Null when the value does not read as its kind (the delivery is refused for it).
 */
export function normalizedVersion(value: unknown, kind: string): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (kind === 'number') return numberVersion(value);
    if (kind === 'timestamp') return timeVersion(value);
    return typeof value === 'string' ? value.slice(0, 200) : typeof value === 'number' ? String(value) : null;
}

function numberVersion(value: unknown): string | null {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    return Number.isFinite(n) ? String(n) : null;
}

function timeVersion(value: unknown): string | null {
    const t = typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value : NaN;
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** The version of a source row for the guard (the field of the rule, normalised); null when it has none. */
export function pushVersion(row: Obj, rule: VersionRule | null): string | null {
    return rule ? normalizedVersion(row[rule.field], rule.kind) : null;
}

export type Delivery = { events: Obj[] } | { problem: 'invalid_body' | 'too_many_events' | 'invalid_event'; message: string };

/** The events of a parsed body, or what is wrong with it. `max`: the most events (0 = no limit). */
export function eventsOf(body: unknown, max: number): Delivery {
    const list = Array.isArray(body) ? body : isObject(body) && Array.isArray(body.events) ? body.events : isObject(body) ? [body] : null;
    if (!list) return { problem: 'invalid_body', message: 'The body is an event (a JSON object), a list of events, or { "events": [...] }.' };
    if (!list.length) return { problem: 'invalid_body', message: 'The body holds no event.' };
    if (max > 0 && list.length > max) return { problem: 'too_many_events', message: `A delivery holds at most ${max} events.` };
    if (!list.every(isObject)) return { problem: 'invalid_event', message: 'An event is a JSON object.' };
    return { events: list as Obj[] };
}

/**
 * What is kept of an event: the allowed columns with plain values (text, number, true/false, null,
 * and a list or object for a json column), at most `maxCell` characters per text. Anything else of the
 * event is dropped here, before it is stored.
 */
export function keptOf(event: Obj, allowed: readonly string[], maxCell: number): Obj {
    const out: Obj = {};
    for (const key of allowed) {
        const v = event[key];
        if (v === undefined) continue;
        out[key] = typeof v === 'string' && maxCell > 0 ? v.slice(0, maxCell) : v;
    }
    return out;
}
