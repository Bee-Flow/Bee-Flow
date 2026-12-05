// A person's own menu, as data: what they keep directly in the menu (`top`), in Pinned (`pinned`) and in the
// categories they made (`groups`). An item is a place of More, or one thing: a project, an agent, an app, a form, a
// webpage or a meeting. Stored per person on the server (`menuLayout` of /ai/user-settings); everything here is
// pure, so the menu, the dialog and the tests change it the same way.
import { PINNABLE_IDS, type PinnableId } from '@/authedApp/morePlaces';

const LEAF_KINDS = ['place', 'project', 'agent', 'app', 'form', 'webpage', 'meeting'] as const;
export type LeafKind = typeof LEAF_KINDS[number];

// Type aliases, not interfaces: they are sent as the request body as they are.
export type MenuLeaf = {
    kind: LeafKind;
    id: string;
    /** The name it had when it was kept: drawn until its own list has answered. */
    label?: string;
};

type MenuGroup = {
    id: string;
    label: string;
    items: MenuLeaf[];
};

export type MenuLayout = {
    top: MenuLeaf[];
    pinned: MenuLeaf[];
    groups: MenuGroup[];
};

/** Where an item sits: directly in the menu, in Pinned, or in a category (its id). */
export type Where = string;
export const TOP: Where = 'top';
export const PINNED: Where = 'pinned';

export const EMPTY_LAYOUT: MenuLayout = { top: [], pinned: [], groups: [] };

/** The server keeps at most this many (usecases/ai/config/menuLayoutSetting.mts). */
const MAX_GROUPS = 30;
const MAX_LABEL = 60;

export const leafKey = (leaf: Pick<MenuLeaf, 'kind' | 'id'>): string => `${leaf.kind}:${leaf.id}`;

const isKind = (value: unknown): value is LeafKind => LEAF_KINDS.some((known) => known === value);
const isPlaceId = (id: string): id is PinnableId => PINNABLE_IDS.some((known) => known === id);

function leafOf(value: unknown): MenuLeaf | null {
    if (!value || typeof value !== 'object') return null;
    const { kind, id, label } = value as { kind?: unknown; id?: unknown; label?: unknown };
    if (!isKind(kind) || typeof id !== 'string' || !id) return null;
    if (kind === 'place' && !isPlaceId(id)) return null;
    return typeof label === 'string' && label ? { kind, id, label } : { kind, id };
}

/** A stored value as a layout: every item once (its first place wins), unknown things left out. Null when it is none. */
export function layoutOf(value: unknown): MenuLayout | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as { top?: unknown; pinned?: unknown; groups?: unknown };
    if (!Array.isArray(raw.top) || !Array.isArray(raw.pinned) || !Array.isArray(raw.groups)) return null;
    const seen = new Set<string>();
    const leaves = (list: unknown[]): MenuLeaf[] => list.map(leafOf).filter((leaf): leaf is MenuLeaf => {
        if (!leaf || seen.has(leafKey(leaf))) return false;
        seen.add(leafKey(leaf));
        return true;
    });
    const top = leaves(raw.top);
    const ids = new Set<string>([TOP, PINNED]);
    const groups: MenuGroup[] = [];
    for (const entry of raw.groups as Array<{ id?: unknown; label?: unknown; items?: unknown } | null>) {
        if (!entry || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id)) continue;
        if (typeof entry.label !== 'string' || !entry.label.trim() || !Array.isArray(entry.items)) continue;
        ids.add(entry.id);
        groups.push({ id: entry.id, label: entry.label.trim().slice(0, MAX_LABEL), items: leaves(entry.items) });
    }
    return { top, pinned: leaves(raw.pinned), groups };
}

/** The menu of someone who only ever kept places of More (the older `menuPins`): those, directly in the menu. */
export function layoutFromPins(pins: readonly unknown[]): MenuLayout {
    const ids = [...new Set(pins)].filter((id): id is PinnableId => typeof id === 'string' && isPlaceId(id));
    return { ...EMPTY_LAYOUT, top: ids.map((id) => ({ kind: 'place' as const, id })) };
}

const containers = (layout: MenuLayout): Array<{ where: Where; items: MenuLeaf[] }> => [
    { where: TOP, items: layout.top },
    { where: PINNED, items: layout.pinned },
    ...layout.groups.map((group) => ({ where: group.id, items: group.items })),
];

function mapItems(layout: MenuLayout, change: (items: MenuLeaf[], where: Where) => MenuLeaf[]): MenuLayout {
    return {
        top: change(layout.top, TOP),
        pinned: change(layout.pinned, PINNED),
        groups: layout.groups.map((group) => ({ ...group, items: change(group.items, group.id) })),
    };
}

/** Where an item is kept, or null when the layout does not place it. */
export function whereIs(layout: MenuLayout, key: string): Where | null {
    return containers(layout).find(({ items }) => items.some((leaf) => leafKey(leaf) === key))?.where ?? null;
}

/** The places of More kept anywhere in the menu, in the order they are drawn. */
export function keptPlaceIds(layout: MenuLayout): PinnableId[] {
    return containers(layout).flatMap(({ items }) => items).filter((leaf) => leaf.kind === 'place').map((leaf) => leaf.id as PinnableId);
}

export const hasLeaf = (layout: MenuLayout, key: string): boolean => whereIs(layout, key) !== null;

/** Without the item, wherever it was. */
export function withoutLeaf(layout: MenuLayout, key: string): MenuLayout {
    return mapItems(layout, (items) => items.filter((leaf) => leafKey(leaf) !== key));
}

/** With the item at the end of `where` (or at `index` there); it leaves the place it had. An unknown category is Pinned. */
export function withLeaf(layout: MenuLayout, leaf: MenuLeaf, where: Where, index?: number): MenuLayout {
    const target = where === TOP || layout.groups.some((group) => group.id === where) ? where : PINNED;
    return mapItems(withoutLeaf(layout, leafKey(leaf)), (items, at) => {
        if (at !== target) return items;
        const next = [...items];
        next.splice(index === undefined ? next.length : Math.max(0, Math.min(index, next.length)), 0, leaf);
        return next;
    });
}

function shiftIn<T>(list: T[], from: number, delta: number): T[] {
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return list;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
}

/** The item one up (-1) or one down (1) among its neighbours. */
export function shiftedLeaf(layout: MenuLayout, key: string, delta: -1 | 1): MenuLayout {
    return mapItems(layout, (items) => shiftIn(items, items.findIndex((leaf) => leafKey(leaf) === key), delta));
}

const newGroupId = (taken: ReadonlySet<string>): string => {
    for (let n = taken.size + 1; ; n++) if (!taken.has(`g${n}`)) return `g${n}`;
};

/** With a new, empty category at the end. Null when the name is empty or there are too many. */
export function withGroup(layout: MenuLayout, name: string): { layout: MenuLayout; id: string } | null {
    const label = name.trim().slice(0, MAX_LABEL);
    if (!label || layout.groups.length >= MAX_GROUPS) return null;
    const id = newGroupId(new Set([TOP, PINNED, ...layout.groups.map((group) => group.id)]));
    return { layout: { ...layout, groups: [...layout.groups, { id, label, items: [] }] }, id };
}

export function renamedGroup(layout: MenuLayout, id: string, name: string): MenuLayout {
    const label = name.trim().slice(0, MAX_LABEL);
    if (!label) return layout;
    return { ...layout, groups: layout.groups.map((group) => (group.id === id ? { ...group, label } : group)) };
}

/** Without the category; what was in it stays in the menu, under Pinned. */
export function withoutGroup(layout: MenuLayout, id: string): MenuLayout {
    const gone = layout.groups.find((group) => group.id === id);
    if (!gone) return layout;
    return { ...layout, pinned: [...layout.pinned, ...gone.items], groups: layout.groups.filter((group) => group.id !== id) };
}

export function shiftedGroup(layout: MenuLayout, id: string, delta: -1 | 1): MenuLayout {
    return { ...layout, groups: shiftIn(layout.groups, layout.groups.findIndex((group) => group.id === id), delta) };
}

/**
 * Pinned with exactly these items in this order. Projects and favourite agents are drawn in Pinned without being
 * placed (their pin and their heart are kept elsewhere); moving one among its neighbours writes the order down first.
 */
export function withPinnedOrder(layout: MenuLayout, drawn: readonly MenuLeaf[]): MenuLayout {
    const placedElsewhere = new Set([...layout.top, ...layout.groups.flatMap((group) => group.items)].map(leafKey));
    return { ...layout, pinned: drawn.filter((leaf) => !placedElsewhere.has(leafKey(leaf))) };
}
