/**
 * The app's name and description belong to the person: the AI builder keeps what they chose.
 *
 * Two copies of them exist: the app's card (studio_apps.name/description, what the app list, the
 * editor header and the rename field show and write) and the definition's `meta` (what the builder
 * reads and the published shell shows). A rename in the editor writes the card only, so the
 * definition can hold an older name: the template's own name, or "Untitled app". Three rules keep
 * the person's choice:
 *
 *   1. `adoptCardMeta`: a builder draft starts from the card's name and description, so the model
 *      never reads an older name as the app's name and the first save carries the person's one.
 *   2. `cardMetaKey`: the draft remembers the meta it started from; persistence.js syncCardMeta
 *      writes the card only when the draft's meta changed after that, never a copy read before.
 *   3. `metaWriteAllowed`: in a chat turn, app_set_meta changes the name or description only
 *      while the app still has the default name, or when the person's own words this turn ask
 *      for a new name or description of the app.
 */

export const DEFAULT_APP_NAME = 'Untitled app';

type Meta = { name?: unknown; description?: unknown; icon?: unknown } & Record<string, unknown>;
type Def = { meta?: Meta } & Record<string, unknown>;
type Card = { name?: unknown; description?: unknown };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** True when the app has no name of its own yet: empty, or the default one. */
export function isDefaultName(name: unknown): boolean {
    const n = text(name);
    return n === '' || n === DEFAULT_APP_NAME;
}

/**
 * The definition with the card's name and description in its meta (a copy; the same object when
 * nothing differs). An empty card value leaves the definition's own.
 */
export function adoptCardMeta<T extends Def>(def: T, card: Card | null | undefined): T {
    if (!def || typeof def !== 'object' || !card) return def;
    const meta: Meta = def.meta && typeof def.meta === 'object' ? def.meta : {};
    const patch: Meta = {};
    const name = text(card.name);
    if (name && name !== text(meta.name)) patch.name = name;
    const description = text(card.description);
    if (description && description !== text(meta.description)) patch.description = description;
    if (!Object.keys(patch).length) return def;
    return { ...def, meta: { ...meta, ...patch } };
}

/**
 * The draft fields a builder that edits an app starts from: the definition with the card's name
 * and description, and the key of that meta, so a save writes the card only after a change.
 */
export function startFromCard<T extends Def>(def: T, card: Card | null | undefined): { def: T; _syncedMetaKey: string } {
    const own = adoptCardMeta(def, card);
    return { def: own, _syncedMetaKey: cardMetaKey(own.meta) };
}

/** The key persistence.js compares to decide whether the card needs a write. */
export function cardMetaKey(meta: Meta | null | undefined): string {
    const m = meta ?? {};
    return `${String(m.name)}\u0000${String(m.description)}\u0000${String(m.icon)}`;
}

// Asks about the APP's own name or description, Dutch and English: "noem de app …", "rename the
// app", "de naam van de app", "appnaam", "geef de app een andere naam", "the app should be called".
// "Noem de knop …" or "een kolom naam in de app" names something else and is no such ask.
// Each line: one way to say it; (de|het|…) is the optional article, (app|applicatie|application) the app.
const ASKS_META_RES = [
    /\b(?:naam|titel|beschrijving|omschrijving|name|title|description)\s+(?:van|of)\s+(?:(?:de|het|deze|onze|mijn|the|this|my|our)\s+)?(?:app|applicatie|application)\b/i,
    /\b(?:app|applicatie|application)\s?(?:naam|titel|beschrijving|omschrijving|name|title|description)\b/i,
    /\b(?:noem|hernoem|herdoop|rename|call|name)\s+(?:(?:de|het|deze|onze|mijn|the|this|my|our)\s+)?(?:app|applicatie|application)\b/i,
    /\b(?:app|applicatie|application)\s+(?:hernoemen|heet|moet\s+heten|mag\s+heten|should\s+be\s+called|is\s+called|must\s+be\s+called)\b/i,
    /\b(?:geef|give)\s+(?:(?:de|het|deze|onze|mijn|the|this|my|our)\s+)?(?:app|applicatie|application)\s+(?:een|a|an)\s+(?:(?:andere|nieuwe|betere|new|different|better)\s+)?(?:naam|titel|beschrijving|omschrijving|name|title|description)\b/i,
    /\b(?:beschrijf|describe)\s+(?:(?:de|het|deze|onze|mijn|the|this|my|our)\s+)?(?:app|applicatie|application)\b/i,
];

/** True when the person's words ask for a new name or description of the app. */
export function asksForAppMeta(message: unknown): boolean {
    const m = typeof message === 'string' ? message : '';
    return m.trim() !== '' && ASKS_META_RES.some((re) => re.test(m));
}

/**
 * Whether a chat turn may change the app's name or description. `personMessage` undefined means
 * no chat turn (an MCP client or another caller that states its own intent): always allowed.
 */
export function metaWriteAllowed(currentName: unknown, personMessage: string | null | undefined): boolean {
    if (personMessage === undefined) return true;
    return isDefaultName(currentName) || asksForAppMeta(personMessage);
}
