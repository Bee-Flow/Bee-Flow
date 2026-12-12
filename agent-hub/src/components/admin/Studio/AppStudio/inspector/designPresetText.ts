/**
 * The theme cards' tooltips in the person's language. A preset's English description lives with
 * its values (server/shared/appDefinition/designPresets.mjs, which the AI builder reads too);
 * the card shows the translated sentence. A preset's name is the name of a look and stays as
 * it is. A preset added later without a line here shows its English description.
 */
import type { TranslateFn } from '@/hooks/useTranslation';

const DESCRIPTIONS: Record<string, readonly [string, string]> = {
    classic: ['studio_editor.presets.classic', 'The familiar look — calm, light and compact enough for any team.'],
    cloud: ['studio_editor.presets.cloud', 'Modern B2B SaaS: light and airy, soft cards, navigation in a sidebar.'],
    atlas: ['studio_editor.presets.atlas', 'A product, not a form: a top bar whose menus open with a line about each screen.'],
    midnight: ['studio_editor.presets.midnight', 'A dark ops console — technical, focused, built for long sessions.'],
    field: ['studio_editor.presets.field', 'A friendly field-service app: big buttons, plenty of air, mobile first.'],
    paper: ['studio_editor.presets.paper', 'Warm and editorial — a back office that reads like a well-set document.'],
    mono: ['studio_editor.presets.mono', 'A dense, businesslike expert tool — no frills, maximum information density.'],
    grove: ['studio_editor.presets.grove', 'Fresh and friendly: a rounded green workspace with its screens in a sidebar.'],
    ember: ['studio_editor.presets.ember', 'Warm and energetic: lifted cards and a strong orange call to action.'],
    signal: ['studio_editor.presets.signal', 'A control room: dark, square and compact, for alerts and incidents.'],
    bloom: ['studio_editor.presets.bloom', 'Soft and personal: round, roomy and warm, for apps people use about people.'],
    ledger: ['studio_editor.presets.ledger', 'Sober and exact: square hairline tables for finance, records and audits.'],
    nocturne: ['studio_editor.presets.nocturne', 'A dark product look: deep surfaces, lifted cards and a product-style menu.'],
};

/** The tooltip of a theme card. */
export function presetDescription(preset: { id: string; description?: string }, t: TranslateFn): string {
    const entry = DESCRIPTIONS[preset.id];
    return entry ? t(entry[0], entry[1]) : (preset.description ?? '');
}

/** The ids this file translates (a test holds it level with the shipped presets). */
export const TRANSLATED_PRESET_IDS = Object.keys(DESCRIPTIONS);
export const PRESET_ENGLISH = Object.fromEntries(Object.entries(DESCRIPTIONS).map(([id, [, en]]) => [id, en]));
