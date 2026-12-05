/**
 * The places of More a person keeps in their menu, part of GET/POST
 * /ai/user-settings. Kept per person on the server, so the menu is the same in
 * every browser. An ordered list of ids; null while the person never chose.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { z } = nodeRequire('../../../utils/zod.js') as typeof import('../../../utils/zod.js');

/** The places that can be kept (agent-hub authedApp/morePlaces.ts, the pinnable ones). */
export const MENU_PIN_IDS = ['tasks', 'meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning'] as const;
type MenuPinId = typeof MENU_PIN_IDS[number];

/** The schema field of POST /ai/user-settings. */
export const menuPinsField = {
    menuPins: z.array(z.enum(MENU_PIN_IDS, { error: () => 'menuPins names a place that cannot be kept in the menu.' })).max(MENU_PIN_IDS.length),
};

/** The config key it is stored under. */
export const menuPinsKey = (userId: string) => `menu_pins_user_${userId}`;

/** A stored value as a list of known places, each once; null when there is none. */
export function menuPinsOf(value: unknown): MenuPinId[] | null {
    if (!Array.isArray(value)) return null;
    return [...new Set(value)].filter((id): id is MenuPinId => MENU_PIN_IDS.some((known) => known === id));
}
