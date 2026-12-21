/** Allowed appearance settings for the app's own navigation. The inspector,
 * the assistant and the renderer all use these keys. No CSS or URLs. */
import { sameJsonValue } from '../format/sameJsonValue.mjs';

export const MENU_CHOICES = {
    tone: ['theme', 'light', 'dark', 'brand'],
    activeStyle: ['fill', 'line', 'outline'],
    density: ['compact', 'regular', 'roomy'],
    weight: ['regular', 'medium', 'bold'],
    side: ['left', 'right'],
    initialState: ['auto', 'expanded', 'collapsed'],
    groupStyle: ['fixed', 'collapsible', 'accordion'],
    mobile: ['drawer', 'bottom'],
} as const;
export const MENU_RANGES = {
    sidebarWidth: [192, 360],
    fontSize: [12, 20],
    iconSize: [14, 24],
    radius: [0, 24],
} as const;
export const MENU_COLORS = [
    'background', 'text', 'icons', 'activeBackground', 'activeText', 'groupText', 'barBackground', 'barText',
] as const;
export const MENU_FLAGS = ['showSearch', 'showIcons', 'showDescriptions', 'showSingle', 'uppercaseGroups'] as const;

type Choices = typeof MENU_CHOICES;
type MenuFields = { [K in keyof Choices]: Choices[K][number] }
    & Record<keyof typeof MENU_RANGES, number>
    & Record<typeof MENU_COLORS[number], string>
    & Record<typeof MENU_FLAGS[number], boolean>;
export type MenuAppearance = Partial<MenuFields>;
export type MenuPatch = { [K in keyof MenuFields]?: MenuFields[K] | null };

const included = (options: readonly string[], key: string) => options.includes(key);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function valid(key: string, value: unknown): boolean {
    if (Object.hasOwn(MENU_CHOICES, key)) {
        return typeof value === 'string' && included(MENU_CHOICES[key as keyof Choices], value);
    }
    if (Object.hasOwn(MENU_RANGES, key)) {
        const [min, max] = MENU_RANGES[key as keyof typeof MENU_RANGES];
        return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
    }
    if (included(MENU_FLAGS, key)) return typeof value === 'boolean';
    return included(MENU_COLORS, key) && typeof value === 'string' && /^#[\da-f]{6}$/iu.test(value);
}

export function menuAppearance(raw: unknown, invalid?: (key: string) => void): MenuAppearance {
    const out: Record<string, unknown> = {};
    if (object(raw)) {
        for (const [k, value] of Object.entries(raw)) {
            if (valid(k, value)) out[k] = value;
            else invalid?.(k);
        }
    } else if (raw != null) invalid?.('');
    return out as MenuAppearance;
}

/** Missing fields are kept. Null resets one setting or the entire menu design. */
export function patchMenuAppearance(current: unknown, patch: unknown, invalid?: (key: string) => void): MenuAppearance | undefined {
    if (patch === null) return;
    const merged = menuAppearance(current);
    if (!object(patch)) invalid?.('');
    else for (const [key, value] of Object.entries(patch)) {
        if (value === null && (Object.hasOwn(MENU_CHOICES, key) || Object.hasOwn(MENU_RANGES, key)
            || included(MENU_FLAGS, key) || included(MENU_COLORS, key))) delete merged[key as keyof MenuFields];
        else if (!valid(key, value)) invalid?.(key);
        else Object.assign(merged, { [key]: value });
    }
    return Object.keys(merged).length ? merged : undefined;
}

function screenOrder(def: Record<string, unknown>) {
    return Array.isArray(def.screens) ? def.screens.filter(object).flatMap(s => typeof s.id === 'string' ? [s.id] : []) : [];
}

/** A turn may only affect the menu. Additions and deletions alone don't reorder
 * existing screens. Both the live chat and its saved history use this signal. */
export function menuChange(before: unknown, after: unknown): 'menu' | 'order' | 'both' | undefined {
    if (!object(before) || !object(after)) return;
    const menu = !sameJsonValue(before.nav ?? null, after.nav ?? null);
    const oldIds = new Set(screenOrder(before));
    const newIds = new Set(screenOrder(after));
    const order = Array.from(oldIds).filter(id => newIds.has(id));
    const reordered = Array.from(newIds).filter(id => oldIds.has(id)).some((id, i) => order[i] !== id);
    if (reordered) return menu ? 'both' : 'order';
    return menu ? 'menu' : undefined;
}
