/**
 * A person's own menu, part of GET/POST /ai/user-settings: what they keep
 * directly in the menu (`top`), in Pinned (`pinned`) and in the categories they
 * made (`groups`). An item is a place of More, or one thing: a project, an
 * agent, an app, a form, a webpage or a meeting. Kept per person on the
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

const ITEM_KINDS = ['place', 'project', 'agent', 'app', 'form', 'webpage', 'meeting'] as const;
/** Generous, so nobody meets them in ordinary use; they keep one settings row small. */
const MAX_ITEMS = 100;
const MAX_GROUPS = 30;

const item = z.object({
    kind: z.enum(ITEM_KINDS),
    id: z.string().trim().min(1).max(200),
    label: z.string().max(200).optional(),
}).refine((leaf) => leaf.kind !== 'place' || MENU_PIN_IDS.some((known) => known === leaf.id), {
    error: 'menuLayout names a place that cannot be kept in the menu.',
});
const items = z.array(item).max(MAX_ITEMS);
const group = z.object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(60),
    items,
});

type Item = { kind: typeof ITEM_KINDS[number]; id: string; label?: string | undefined };
type Group = { id: string; label: string; items: Item[] };
export type MenuLayout = { top: Item[]; pinned: Item[]; groups: Group[] };

/** The schema field of POST /ai/user-settings. */
export const menuLayoutField = {
    menuLayout: z.object({ top: items, pinned: items, groups: z.array(group).max(MAX_GROUPS) }),
};

/** The config key it is stored under. */
export const menuLayoutKey = (userId: string) => `menu_layout_user_${userId}`;

/** A stored value as a layout; null when there is none or it is not one. */
export function menuLayoutOf(value: unknown): MenuLayout | null {
    const parsed = menuLayoutField.menuLayout.safeParse(value);
    return parsed.success ? parsed.data : null;
}

/** What is stored for a validated body: every item once (its first place wins), every category once. */
export function menuLayoutValue(layout: MenuLayout): MenuLayout {
    const seen = new Set<string>();
    const once = (list: Item[]) => list.filter((leaf) => {
        const key = `${leaf.kind}:${leaf.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const top = once(layout.top);
    const groupIds = new Set<string>();
    const groups = layout.groups
        .filter((entry) => !groupIds.has(entry.id) && !!groupIds.add(entry.id))
        .map((entry) => ({ ...entry, items: once(entry.items) }));
    return { top, pinned: once(layout.pinned), groups };
}
