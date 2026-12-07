// A person's own menu, as data: what they keep directly in the menu (`top`), in Pinned (`pinned`) and in the
// categories they made (`groups`). An item is a place of More, or one thing: a project, an agent, an app, a form, a
// webpage, a meeting, a section of Studio or a page of the admin dashboard. Any of the three parts can also hold a submenu: a row with a name that folds open over items
// of its own, one level deep (a submenu holds no submenu). Stored per person on the server (`menuLayout` of
// /ai/user-settings); everything here is pure, so the menu, the dialog and the tests change it the same way.
import { PINNABLE_IDS, type PinnableId } from '@/authedApp/morePlaces';

const LEAF_KINDS = ['place', 'project', 'agent', 'app', 'form', 'webpage', 'meeting', 'studio', 'admin'] as const;
export type LeafKind = typeof LEAF_KINDS[number];
export const SUBMENU = 'menu';

// Type aliases, not interfaces: they are sent as the request body as they are.
export type MenuLeaf = {
    kind: LeafKind;
    id: string;
    /** The name it had when it was kept: drawn until its own list has answered. */
    label?: string;
};

export type SubMenu = {
    kind: typeof SUBMENU;
    id: string;
    label: string;
    items: MenuLeaf[];
};

/** What a part of the menu holds: an item, or a submenu of items. */
export type MenuEntry = MenuLeaf | SubMenu;

type MenuGroup = {
    id: string;
    label: string;
    items: MenuEntry[];
};

export type MenuLayout = {
    top: MenuEntry[];
    pinned: MenuEntry[];
    groups: MenuGroup[];
};

/** Where an item sits: directly in the menu, in Pinned, in a category or in a submenu (their id). */
export type Where = string;
export const TOP: Where = 'top';
export const PINNED: Where = 'pinned';

export const EMPTY_LAYOUT: MenuLayout = { top: [], pinned: [], groups: [] };

/** The server keeps at most this many (usecases/ai/config/menuLayoutSetting.mts). */
const MAX_GROUPS = 30;
const MAX_SUBMENUS = 30;
const MAX_LABEL = 60;
const MAX_ITEM_LABEL = 200;

export const leafKey = (entry: Pick<MenuEntry, 'kind' | 'id'>): string => `${entry.kind}:${entry.id}`;
export const isSubMenu = (entry: MenuEntry): entry is SubMenu => entry.kind === SUBMENU;
const isLeaf = (entry: MenuEntry): entry is MenuLeaf => entry.kind !== SUBMENU;

const isKind = (value: unknown): value is LeafKind => LEAF_KINDS.some((known) => known === value);
const isPlaceId = (id: string): id is PinnableId => PINNABLE_IDS.some((known) => known === id);
const labelOf = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, MAX_LABEL) : '');

function leafOf(value: unknown): MenuLeaf | null {
    if (!value || typeof value !== 'object') return null;
    const { kind, id, label } = value as { kind?: unknown; id?: unknown; label?: unknown };
    if (!isKind(kind) || typeof id !== 'string' || !id) return null;
    if (kind === 'place' && !isPlaceId(id)) return null;
    return typeof label === 'string' && label ? { kind, id, label } : { kind, id };
}

/** Reads the parts of a stored menu: every item once (its first place wins), every category and submenu id once. */
function reader() {
    const seen = new Set<string>();
    const ids = new Set<string>([TOP, PINNED]);
    const leaves = (list: unknown[]): MenuLeaf[] => list.map(leafOf).filter((leaf): leaf is MenuLeaf => {
        if (!leaf || seen.has(leafKey(leaf))) return false;
        seen.add(leafKey(leaf));
        return true;
    });
    /** A new id with a name, or null: what a category and a submenu both need. */
    const named = (raw: { id?: unknown; label?: unknown; items?: unknown } | null): { id: string; label: string; items: unknown[] } | null => {
        if (!raw || typeof raw.id !== 'string' || !raw.id || ids.has(raw.id)) return null;
        const label = labelOf(raw.label);
        if (!label || !Array.isArray(raw.items)) return null;
        ids.add(raw.id);
        return { id: raw.id, label, items: raw.items };
    };
    const entries = (list: unknown[]): MenuEntry[] => list.flatMap((value): MenuEntry[] => {
        if ((value as { kind?: unknown } | null)?.kind !== SUBMENU) return leaves([value]);
        const sub = named(value as { id?: unknown });
        return sub ? [{ kind: SUBMENU, id: sub.id, label: sub.label, items: leaves(sub.items) }] : [];
    });
    return { entries, named };
}

/** A stored value as a layout: every item once (its first place wins), unknown things left out. Null when it is none. */
export function layoutOf(value: unknown): MenuLayout | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as { top?: unknown; pinned?: unknown; groups?: unknown };
    if (!Array.isArray(raw.top) || !Array.isArray(raw.pinned) || !Array.isArray(raw.groups)) return null;
    const { entries, named } = reader();
    const top = entries(raw.top);
    const groups = (raw.groups as Array<{ id?: unknown } | null>).flatMap((entry): MenuGroup[] => {
        const group = named(entry);
        return group ? [{ id: group.id, label: group.label, items: entries(group.items) }] : [];
    });
    return { top, pinned: entries(raw.pinned), groups };
}

/** The menu of someone who only ever kept places of More (the older `menuPins`): those, directly in the menu. */
export function layoutFromPins(pins: readonly unknown[]): MenuLayout {
    const ids = [...new Set(pins)].filter((id): id is PinnableId => typeof id === 'string' && isPlaceId(id));
    return { ...EMPTY_LAYOUT, top: ids.map((id) => ({ kind: 'place' as const, id })) };
}

/** The three parts and the categories: what can hold a submenu. */
const parts = (layout: MenuLayout): Array<{ where: Where; items: MenuEntry[] }> => [
    { where: TOP, items: layout.top },
    { where: PINNED, items: layout.pinned },
    ...layout.groups.map((group) => ({ where: group.id, items: group.items })),
];

/** Every submenu, with the part it is in. */
export const subMenus = (layout: MenuLayout): Array<{ menu: SubMenu; within: Where }> => (
    parts(layout).flatMap(({ where, items }) => items.filter(isSubMenu).map((menu) => ({ menu, within: where })))
);

/** Everything that holds items: the parts, and the submenus in them. */
const containers = (layout: MenuLayout): Array<{ where: Where; items: MenuEntry[] }> => [
    ...parts(layout),
    ...subMenus(layout).map(({ menu }) => ({ where: menu.id, items: menu.items as MenuEntry[] })),
];

/** Changes the items of every part, then of every submenu left in them (which keeps holding items only). */
function mapItems(layout: MenuLayout, change: (items: MenuEntry[], where: Where) => MenuEntry[]): MenuLayout {
    const part = (items: MenuEntry[], where: Where): MenuEntry[] => change(items, where).map((entry) => (
        isSubMenu(entry) ? { ...entry, items: change(entry.items, entry.id).filter(isLeaf) } : entry
    ));
    return {
        top: part(layout.top, TOP),
        pinned: part(layout.pinned, PINNED),
        groups: layout.groups.map((group) => ({ ...group, items: part(group.items, group.id) })),
    };
}

/** Where an item or a submenu is kept, or null when the layout does not place it. */
export function whereIs(layout: MenuLayout, key: string): Where | null {
    return containers(layout).find(({ items }) => items.some((entry) => leafKey(entry) === key))?.where ?? null;
}

/** The places of More kept anywhere in the menu, in the order they are drawn. */
export function keptPlaceIds(layout: MenuLayout): PinnableId[] {
    return containers(layout).flatMap(({ items }) => items).filter((entry) => entry.kind === 'place').map((entry) => entry.id as PinnableId);
}

export const hasLeaf = (layout: MenuLayout, key: string): boolean => whereIs(layout, key) !== null;

/** Without the item, wherever it was. A submenu goes with what is in it. */
export function withoutLeaf(layout: MenuLayout, key: string): MenuLayout {
    return mapItems(layout, (items) => items.filter((entry) => leafKey(entry) !== key));
}

/** The part of the menu something goes to: the one asked for when it exists, else Pinned. A submenu goes into a part, never into a submenu. */
function targetOf(layout: MenuLayout, entry: MenuEntry, where: Where): Where {
    if (where === TOP || layout.groups.some((group) => group.id === where)) return where;
    const sub = subMenus(layout).find(({ menu }) => menu.id === where);
    if (!sub) return PINNED;
    return isSubMenu(entry) ? sub.within : where;
}

/**
 * With the item (or the submenu, with what is in it) at the end of `where` (or at `index` there); it leaves the place
 * it had. A category or a submenu that is gone is Pinned.
 */
export function withLeaf(layout: MenuLayout, entry: MenuEntry, where: Where, index?: number): MenuLayout {
    const target = targetOf(layout, entry, where);
    // A submenu that is in the menu already moves as it is stored, with what is in it.
    const moving = isSubMenu(entry) ? subMenus(layout).find(({ menu }) => menu.id === entry.id)?.menu ?? entry : entry;
    return mapItems(withoutLeaf(layout, leafKey(entry)), (items, at) => {
        if (at !== target) return items;
        const next = [...items];
        next.splice(index === undefined ? next.length : Math.max(0, Math.min(index, next.length)), 0, moving);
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

/** The item or the submenu one up (-1) or one down (1) among its neighbours. */
export function shiftedLeaf(layout: MenuLayout, key: string, delta: -1 | 1): MenuLayout {
    return mapItems(layout, (items) => shiftIn(items, items.findIndex((entry) => leafKey(entry) === key), delta));
}

const takenIds = (layout: MenuLayout): Set<string> => new Set([TOP, PINNED, ...layout.groups.map((group) => group.id), ...subMenus(layout).map(({ menu }) => menu.id)]);
const newId = (prefix: string, taken: ReadonlySet<string>): string => {
    for (let n = 1; ; n++) if (!taken.has(`${prefix}${n}`)) return `${prefix}${n}`;
};

/** With a new, empty category at the end. Null when the name is empty or there are too many. */
export function withGroup(layout: MenuLayout, name: string): { layout: MenuLayout; id: string } | null {
    const label = labelOf(name);
    if (!label || layout.groups.length >= MAX_GROUPS) return null;
    const id = newId('g', takenIds(layout));
    return { layout: { ...layout, groups: [...layout.groups, { id, label, items: [] }] }, id };
}

/**
 * With a new, empty submenu at the end of `where` (asked from inside a submenu: beside it, in the same part). Null
 * when the name is empty or there are too many.
 */
export function withSubMenu(layout: MenuLayout, name: string, where: Where): { layout: MenuLayout; id: string } | null {
    const label = labelOf(name);
    if (!label || subMenus(layout).length >= MAX_SUBMENUS) return null;
    const menu: SubMenu = { kind: SUBMENU, id: newId('m', takenIds(layout)), label, items: [] };
    return { layout: withLeaf(layout, menu, where), id: menu.id };
}

/** Another name for a category or a submenu. */
export function renamed(layout: MenuLayout, id: string, name: string): MenuLayout {
    const label = labelOf(name);
    if (!label) return layout;
    const relabel = (items: MenuEntry[]) => items.map((entry) => (isSubMenu(entry) && entry.id === id ? { ...entry, label } : entry));
    return {
        top: relabel(layout.top),
        pinned: relabel(layout.pinned),
        groups: layout.groups.map((group) => ({ ...group, label: group.id === id ? label : group.label, items: relabel(group.items) })),
    };
}

/** Without the category; what was in it stays in the menu, under Pinned. */
export function withoutGroup(layout: MenuLayout, id: string): MenuLayout {
    const gone = layout.groups.find((group) => group.id === id);
    if (!gone) return layout;
    return { ...layout, pinned: [...layout.pinned, ...gone.items], groups: layout.groups.filter((group) => group.id !== id) };
}

/** Without the submenu; what was in it takes its place, in the part it was in. */
export function withoutSubMenu(layout: MenuLayout, id: string): MenuLayout {
    const loose = (items: MenuEntry[]) => items.flatMap((entry): MenuEntry[] => (isSubMenu(entry) && entry.id === id ? entry.items : [entry]));
    return { top: loose(layout.top), pinned: loose(layout.pinned), groups: layout.groups.map((group) => ({ ...group, items: loose(group.items) })) };
}

export function shiftedGroup(layout: MenuLayout, id: string, delta: -1 | 1): MenuLayout {
    return { ...layout, groups: shiftIn(layout.groups, layout.groups.findIndex((group) => group.id === id), delta) };
}

/**
 * Pinned with these entries in this order. Projects and favourite agents are drawn in Pinned without being
 * placed (their pin and their heart are kept elsewhere); moving one among its neighbours writes the order down first.
 * What Pinned keeps but this device does not draw (a section of Studio on a phone, a thing whose list has not
 * answered yet) stays where it was: the layout is the person's on every device.
 */
export function withPinnedOrder(layout: MenuLayout, drawn: readonly MenuEntry[]): MenuLayout {
    const elsewhere = containers(layout).filter(({ where }) => where !== PINNED).flatMap(({ items }) => items).map(leafKey);
    const placedElsewhere = new Set(elsewhere);
    const stored = new Map(layout.pinned.filter(isSubMenu).map((menu) => [menu.id, menu]));
    const pinned = drawn.filter((entry) => !placedElsewhere.has(leafKey(entry))).map((entry) => (isSubMenu(entry) ? stored.get(entry.id) ?? entry : entry));
    const drawnKeys = new Set(drawn.map(leafKey));
    layout.pinned.forEach((entry, index) => {
        if (!drawnKeys.has(leafKey(entry))) pinned.splice(Math.min(index, pinned.length), 0, entry);
    });
    return { ...layout, pinned };
}

/** The row of Pinned one up (-1) or one down (1) among the rows drawn there, the order then written down. */
export function withPinnedShift(layout: MenuLayout, drawn: readonly MenuEntry[], key: string, delta: -1 | 1): MenuLayout {
    const rows = [...drawn];
    const order = shiftIn(rows, rows.findIndex((entry) => leafKey(entry) === key), delta);
    return order === rows ? layout : withPinnedOrder(layout, order);
}

/**
 * Every item's name cut to the length the server keeps. The name is only the caption drawn until the thing's own
 * list answers, but a longer one (an agent or a meeting may have one) would make the server refuse the whole menu.
 */
export function withShortItemLabels(layout: MenuLayout): MenuLayout {
    const clip = (entry: MenuEntry): MenuEntry => (
        isLeaf(entry) && entry.label && entry.label.length > MAX_ITEM_LABEL ? { ...entry, label: entry.label.slice(0, MAX_ITEM_LABEL) } : entry
    );
    return mapItems(layout, (items) => items.map(clip));
}

/** Something of this kind is kept somewhere in the menu. */
export const hasKind = (layout: MenuLayout, kind: LeafKind): boolean => containers(layout).some(({ items }) => items.some((entry) => entry.kind === kind));
