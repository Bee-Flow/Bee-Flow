import type { TranslateFn } from '@/hooks/useTranslation';
import { definitionPartLabel } from './partSession';
import type { AppDefinition } from '../inspector/appDefinition';
import { sayMsg } from '../tests/sayMsg';
import type { Msg } from '../tests/sayMsg';

interface NamedTable { id?: string; key?: string; name?: string }
/** The data model objects a part key can name: its tables, connections and measures (or just the tables). */
export type NamedObjects = NamedTable[] | { tables?: unknown; connectors?: unknown; measures?: unknown; roles?: unknown };

/** The list of objects of one kind of the data model, from the model or a plain list of tables. */
function listOf(objects: NamedObjects, kind: string): NamedTable[] {
    if (Array.isArray(objects)) return kind === 'table' || kind === 'recipe' ? objects : [];
    const key = kind === 'connector' ? 'connectors' : kind === 'measure' ? 'measures' : 'tables';
    const list = objects[key];
    return Array.isArray(list) ? list as NamedTable[] : [];
}

/** The name of an object of the data model, or '' when it has none here (gone, or never named). */
function objectName(objects: NamedObjects, kind: string, id: string): string {
    const found = listOf(objects, kind).find((x) => x && x.id === id);
    return String(found?.name || found?.key || '').trim();
}

const MODEL_WORDS: Record<string, [string, string, string, string]> = {
    table: ['studio_builders.part_table', 'Table {name}', 'studio_builders.part_table_unnamed', 'A table that is not in the model any more'],
    recipe: ['studio_builders.part_recipe', 'The recipe of {name}', 'studio_builders.part_recipe_unnamed', 'The recipe of a table that is not in the model any more'],
    connector: ['studio_builders.part_connector', 'Connection {name}', 'studio_builders.part_connector_unnamed', 'A connection without a name'],
    measure: ['studio_builders.part_measure', 'Measure {name}', 'studio_builders.part_measure_unnamed', 'A measure without a name'],
};

/** What a part key reads as: a screen, an action or an object of the data model by its name, never its id. */
export function partText(part: string, definition: AppDefinition | null, objects: NamedObjects, t: TranslateFn): string {
    if (part.startsWith('model:')) {
        const [, kind, ...rest] = part.split(':');
        const words = MODEL_WORDS[kind];
        if (!words) return t('studio_builders.part_access', 'Roles and access of the data');
        const name = objectName(objects, kind, rest.join(':'));
        return name ? t(words[0], words[1], { name }) : t(words[2], words[3]);
    }
    const label = definitionPartLabel(part, definition);
    if (label.kind === 'screen') return label.name ? t('studio_builders.part_screen', 'Screen {name}', { name: label.name }) : t('studio_builders.part_screen_unnamed', 'A screen without a name');
    if (label.kind === 'action') return label.name ? t('studio_builders.part_action', 'Action {name}', { name: label.name }) : t('studio_builders.part_action_unnamed', 'An action without a name');
    if (label.kind === 'order') return t('studio_builders.part_order', 'The order of the screens');
    return t('studio_builders.part_app', 'The app settings (theme, roles, triggers)');
}

/** Each reason of a held change in the person's language; the server's English line when it has no key. */
export function reasonTexts(t: TranslateFn, reasons: string[], msgs: Array<Msg | null> | undefined): string[] {
    return reasons.map((r, i) => sayMsg(t, msgs?.[i] ?? null, r));
}

/**
 * What waits for the owner and why, in one sentence: said at save time to the builder. A save added
 * to their change of the part that already waits says so: both wait, as one change, with every reason.
 */
export function heldSentence(t: TranslateFn, held: { part: string; reasons: string[]; reasonMsgs?: Array<Msg | null>; joined?: boolean }, definition: AppDefinition | null, objects: NamedObjects = []): string {
    const vars = { part: partText(held.part, definition, objects, t), reasons: reasonTexts(t, held.reasons, held.reasonMsgs).join(' ') };
    return held.joined
        ? t('studio_builders.held_part_joined_toast', 'Added to your change of {part} that waits for the owner. Together they wait as one change: {reasons}', vars)
        : t('studio_builders.held_part_toast', '{part} waits for the owner: {reasons}', vars);
}
