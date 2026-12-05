/**
 * A person's own menu, part of GET/POST /ai/user-settings: what they keep
 * directly in the menu (`top`), in Pinned (`pinned`) and in the categories they
 * made (`groups`). An item is a place of More, or one thing: a project, an
 * agent, an app, a form, a webpage, a meeting, a section of Studio or a page
 * of the admin dashboard. A part can also hold a submenu: a name over items
 * of its own, one level deep. Kept per person on the
 * server, so the menu is the same in every browser; null while the person
 * never arranged anything (the client then starts from `menuPins`).
 *
 * The label of an item is what the client showed when it was kept: the menu
 * draws it until the thing's own list has answered. Whether the person may
 * still open the thing is decided where it opens, never here.
 */

import { createRequire } from 'node:module';
import { MENU_PIN_IDS } from './menuPinsSetting.mts';

const nodeRequire = createRequire(import.meta.url);
const { z } = nodeRequire('../../../utils/zod.js') as typeof import('../../../utils/zod.js');

const ITEM_KINDS = ['place', 'project', 'agent', 'app', 'form', 'webpage', 'meeting', 'studio', 'admin'] as const;
const SUBMENU = 'menu';
/** Generous, so nobody meets them in ordinary use; they keep one settings row small. */
const MAX_ITEMS = 100;
const MAX_GROUPS = 30;

type Leaf = { kind: typeof ITEM_KINDS[number]; id: string; label?: string | undefined };
type Entry = { kind: Leaf['kind'] | typeof SUBMENU; id: string; label?: string | undefined; items?: Leaf[] | undefined };
type Group = { id: string; label: string; items: Entry[] };
export type MenuLayout = { top: Entry[]; pinned: Entry[]; groups: Group[] };

const keepable = (entry: { kind: string; id: string }) => entry.kind !== 'place' || MENU_PIN_IDS.some((known) => known === entry.id);
const NOT_KEEPABLE = { error: 'menuLayout names a place that cannot be kept in the menu.' };

const id = z.string().trim().min(1).max(200);
const leaf = z.object({ kind: z.enum(ITEM_KINDS), id, label: z.string().max(200).optional() }).refine(keepable, NOT_KEEPABLE);
/** An item, or a submenu (kind `menu`): a name and the items in it. */
const entry = z.object({
    kind: z.enum([...ITEM_KINDS, SUBMENU]),
    id,
    label: z.string().max(200).optional(),
    items: z.array(leaf).max(MAX_ITEMS).optional(),
}).refine(keepable, NOT_KEEPABLE).refine((value) => (value.kind === SUBMENU ? !!value.label?.trim() && !!value.items : value.items === undefined), {
    error: 'A submenu needs a name and its items; anything else has no items.',
});
const entries = z.array(entry).max(MAX_ITEMS);
const group = z.object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(60),
    items: entries,
});

/** The schema field of POST /ai/user-settings. */
export const menuLayoutField = {
    menuLayout: z.object({ top: entries, pinned: entries, groups: z.array(group).max(MAX_GROUPS) }),
};

/** The config key it is stored under. */
export const menuLayoutKey = (userId: string) => `menu_layout_user_${userId}`;

/** A stored value as a layout; null when there is none or it is not one. */
export function menuLayoutOf(value: unknown): MenuLayout | null {
    const parsed = menuLayoutField.menuLayout.safeParse(value);
    return parsed.success ? parsed.data : null;
}

/** What is stored for a validated body: every item once (its first place wins), every category and submenu once. */
export function menuLayoutValue(layout: MenuLayout): MenuLayout {
    const seen = new Set<string>();
    const first = (key: string) => !seen.has(key) && !!seen.add(key);
    const once = (list: Entry[]): Entry[] => list
        .filter((item) => first(`${item.kind}:${item.id}`))
        .map((item) => (item.items ? { ...item, items: item.items.filter((inner) => first(`${inner.kind}:${inner.id}`)) } : item));
    const top = once(layout.top);
    const groups = layout.groups
        .filter((item) => first(`group:${item.id}`))
        .map((item) => ({ ...item, items: once(item.items) }));
    return { top, pinned: once(layout.pinned), groups };
}
