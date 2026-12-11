/**
 * The names a person gave the parts of one version of an app, so every sentence of the check
 * before publication names a screen, an action, a role, a table or a field the way the person
 * knows it, never by an internal id.
 *
 *   screen   its name; without one "a screen without a name"
 *   action   its name; without one the label of the button that runs it, or the screen of the form
 *            whose sending runs it; else what it does, as the Tests view says it (./actionWords.mts),
 *            numbered when two read the same
 *   table    its name, else its key; a field likewise ("Customers › E-mail")
 *   trigger  its name; a web hook address without one by the action it starts
 *   role     `public` an anonymous visitor; `app` everyone who can open the app, but only while
 *            the default mapping gives it and no declaration names it; any other role its label
 *            (model) or name (definition), else its key
 *
 * The book of a version travels in its access contract (accessContract.mts), so a comparison of
 * two contracts names a part that is gone by the name it had. Pure.
 */

import { actionsOf, fieldsOf, indexTables, isObject, listOf, tableKeyOf, textOf, walkNodes } from './defWalk.mts';
import { describedActions } from './actionWords.mts';
import { msg } from './say.mts';
import type { Msg, MsgValue } from './say.mts';
import { nodeActionRefs } from '../nodeActionRefs.mts';

export type NameBook = {
    screens: Record<string, string>; actions: Record<string, string>; buttons: Record<string, string>;
    tables: Record<string, string>; fields: Record<string, string>; roles: Record<string, string>;
    triggers: Record<string, string>; measures: Record<string, string>;
    /** The roles a version declares (model roles, definition roles): who can be given one. */
    declared: string[];
    /** The role the mapping gives everybody who opens the app (roleMapping.default); absent in an older book. */
    defaultRole?: string | null;
    /** What an action without a name or a button label does (./actionWords.mts); absent in an older book. */
    described?: Record<string, Msg>;
    /** The action each trigger starts, to name a trigger without a name; absent in an older book. */
    starts?: Record<string, string>;
    /** Per action a form runs when it is sent, the name of the form's screen; absent in an older book. */
    forms?: Record<string, string>;
};

export const EVERYONE_ROLE = 'app';
export const PUBLIC_ROLE = 'public';

const clean = (v: unknown): string => textOf(v).trim();

/**
 * Per action, what a person clicks to run it: the label of a button (or of any part with a label),
 * and for a form the screen it is on (a form is sent, its title is no button). `screens`: id → name.
 */
export function actionPlaces(def: unknown, screens: Readonly<Record<string, string>>): { buttons: Record<string, string>; forms: Record<string, string> } {
    const buttons: Record<string, string> = {};
    const forms: Record<string, string> = {};
    walkNodes(def, ({ node, screenId }) => {
        if (node.type === 'form') {
            for (const ref of nodeActionRefs(node)) if (screens[screenId] && !Object.hasOwn(forms, ref.actionId)) forms[ref.actionId] = screens[screenId];
            return;
        }
        const props = isObject(node.props) ? node.props : {};
        const label = clean(props.label) || clean(props.text) || clean(props.title);
        if (!label) return;
        for (const ref of nodeActionRefs(node)) if (!Object.hasOwn(buttons, ref.actionId)) buttons[ref.actionId] = label;
    });
    return { buttons, forms };
}

/** The first non-empty name of an object under any of `keys`. */
const nameIn = (o: Record<string, unknown>, ...keys: string[]): string => keys.map((k) => clean(o[k])).find((x) => !!x) ?? '';

function definitionNames(d: Record<string, unknown>, def: unknown, book: NameBook): void {
    for (const t of listOf(d.triggers)) if (isObject(t) && clean(t.id) && nameIn(t, 'name', 'label')) book.triggers[clean(t.id)] = nameIn(t, 'name', 'label');
    book.starts = {};
    for (const t of listOf(d.triggers)) if (isObject(t) && clean(t.id) && clean(t.actionId)) book.starts[clean(t.id)] = clean(t.actionId);
    for (const s of listOf(d.screens)) if (isObject(s) && clean(s.id) && clean(s.name)) book.screens[clean(s.id)] = clean(s.name);
    for (const [id, a] of actionsOf(def)) if (clean(a.name)) book.actions[id] = clean(a.name);
    const places = actionPlaces(def, book.screens);
    book.buttons = places.buttons;
    book.forms = places.forms;
    book.described = describedActions(def, { ...book.forms, ...book.buttons, ...book.actions });
}

function tableNames(model: unknown, book: NameBook): void {
    for (const t of indexTables(model).tables) {
        const key = tableKeyOf(t);
        const name = clean(t.name) || key;
        book.tables[key] = name;
        if (clean(t.id)) book.tables[clean(t.id)] = name;
        for (const f of fieldsOf(t)) {
            const fieldName = nameIn(f, 'name', 'key');
            for (const ref of [clean(f.key), clean(f.id)]) if (ref) book.fields[`${key}.${ref}`] = fieldName;
        }
    }
}

function roleNames(d: Record<string, unknown>, m: Record<string, unknown>, book: NameBook): void {
    const declared = new Set<string>();
    for (const r of listOf(m.roles)) if (isObject(r) && clean(r.key)) { declared.add(clean(r.key)); book.roles[clean(r.key)] = nameIn(r, 'label', 'name', 'key'); }
    for (const r of listOf(d.roles)) if (isObject(r) && clean(r.id)) { declared.add(clean(r.id)); book.roles[clean(r.id)] ??= nameIn(r, 'name', 'id'); }
    book.declared = [...declared].sort();
    const mapping = isObject(m.roleMapping) ? m.roleMapping : {};
    book.defaultRole = clean(mapping.default) || null;
}

/** The names of one version: the definition with the data model it runs on. */
export function nameBook(def: unknown, model: unknown): NameBook {
    const d = isObject(def) ? def : {};
    const m = isObject(model) ? model : {};
    const book: NameBook = emptyBook();
    definitionNames(d, def, book);
    for (const x of listOf(m.measures)) if (isObject(x) && nameIn(x, 'key', 'id')) book.measures[nameIn(x, 'key', 'id')] = nameIn(x, 'name', 'key', 'id');
    tableNames(model, book);
    roleNames(d, m, book);
    return book;
}

export function emptyBook(): NameBook {
    return { screens: {}, actions: {}, buttons: {}, tables: {}, fields: {}, roles: {}, triggers: {}, measures: {}, declared: [] };
}

const defaultOf = (b: NameBook): Pick<NameBook, 'defaultRole'> => (b.defaultRole === undefined ? {} : { defaultRole: b.defaultRole });

/** One book over two versions: the newer name wins, a part that is gone keeps the name it had. */
export function mergeBooks(older: NameBook | null | undefined, newer: NameBook | null | undefined): NameBook {
    const a = older ?? emptyBook();
    const b = newer ?? emptyBook();
    return {
        screens: { ...a.screens, ...b.screens }, actions: { ...a.actions, ...b.actions }, buttons: { ...a.buttons, ...b.buttons },
        tables: { ...a.tables, ...b.tables }, fields: { ...a.fields, ...b.fields }, roles: { ...a.roles, ...b.roles },
        triggers: { ...a.triggers, ...b.triggers }, measures: { ...a.measures, ...b.measures },
        declared: [...new Set([...a.declared, ...b.declared])].sort(),
        ...defaultOf(newer ? b : a),
        ...(a.described || b.described ? { described: { ...a.described, ...b.described } } : {}),
        ...(a.starts || b.starts ? { starts: { ...a.starts, ...b.starts } } : {}),
        ...(a.forms || b.forms ? { forms: { ...a.forms, ...b.forms } } : {}),
    };
}

/**
 * `app` is everyone who can open the app only while the default mapping gives it and nothing
 * declares it with a name of its own (an older book without the mapping keeps the old reading).
 */
export function isEveryoneRole(role: string | null, book: NameBook): boolean {
    if (role !== EVERYONE_ROLE || book.declared.includes(role)) return false;
    return book.defaultRole === undefined || book.defaultRole === EVERYONE_ROLE;
}

/** Who a role is, for a person. */
export function roleValue(role: string | null, book: NameBook): Msg {
    if (role === PUBLIC_ROLE) return msg('studio_golive.role_public');
    if (!role || isEveryoneRole(role, book)) return msg('studio_golive.role_everyone');
    return msg('studio_golive.role_named', { name: book.roles[role] ?? role });
}

/** A role in a role mapping ("gets the role X"): the undeclared `app` role is the access everyone has. */
export function mappedRoleValue(role: string | null, book: NameBook): Msg {
    if (!role) return msg('studio_golive.mapping_none');
    if (role === EVERYONE_ROLE && !book.declared.includes(role)) return msg('studio_golive.mapping_everyone');
    return msg('studio_golive.role_named', { name: book.roles[role] ?? role });
}

/** "the screen “Deals”", or "a screen without a name". */
export function screenValue(id: string, book: NameBook): Msg {
    return book.screens[id] ? msg('studio_golive.screen_named', { name: book.screens[id] }) : msg('studio_golive.screen_unnamed');
}

/** "the action “Send”", "the action of the button “Send”", "the action of the form on “Intake”", or "an action without a name". */
export function actionValue(id: string, book: NameBook): Msg {
    if (book.actions[id]) return msg('studio_golive.action_named', { name: book.actions[id] });
    if (book.buttons[id]) return msg('studio_golive.action_of_button', { label: book.buttons[id] });
    if (book.forms?.[id]) return msg('studio_golive.action_of_form', { screen: book.forms[id] });
    if (book.described?.[id]) return msg('studio_golive.action_named', { name: book.described[id] });
    return msg('studio_golive.action_unnamed');
}

/** The bare name of a screen or action for a list of places ("Deals, Send"); null without one. */
export function placeName(kind: 'screen' | 'action', id: string, book: NameBook): string | null {
    if (kind === 'screen') return book.screens[id] ?? null;
    return book.actions[id] ?? book.buttons[id] ?? null;
}

export function triggerValue(id: string, book: NameBook): Msg {
    if (book.triggers[id]) return msg('studio_golive.trigger_named', { name: book.triggers[id] });
    const action = book.starts?.[id];
    return action ? msg('studio_golive.trigger_of', { action: actionValue(action, book) }) : msg('studio_golive.trigger_unnamed');
}

export function measureValue(ref: string, book: NameBook): string {
    return book.measures[ref] ?? ref;
}

/** The word for a field type, as the tables panel shows it. */
const TYPE_KEYS: Readonly<Record<string, string>> = Object.freeze({
    text: 'studio_apps_tables.designer.type_text', richtext: 'studio_apps_tables.designer.type_richtext',
    number: 'studio_apps_tables.designer.type_number', integer: 'studio_tests.type_integer', date: 'studio_apps_tables.designer.type_date',
    datetime: 'studio_apps_tables.designer.type_datetime', bool: 'studio_apps_tables.designer.type_bool',
    select: 'studio_apps_tables.designer.type_select', multiselect: 'studio_apps_tables.designer.type_multiselect',
    relation: 'studio_apps_tables.designer.type_relation', file: 'studio_apps_tables.designer.type_file',
    computed: 'studio_apps_tables.designer.type_computed', autonumber: 'studio_apps_fieldtypes.type_autonumber',
    json: 'studio_apps_fieldtypes.type_json', user: 'studio_apps_fieldtypes.type_user',
    lookup: 'studio_apps_di.type_lookup', rollup: 'studio_apps_di.type_rollup',
});

/** The key of the word for a field type, or null for a type without one. */
export function typeKeyOf(type: string): string | null {
    return Object.hasOwn(TYPE_KEYS, type) ? TYPE_KEYS[type] : null;
}

export function typeValue(type: string): MsgValue {
    const k = typeKeyOf(type);
    return k ? msg(k) : type;
}

export function tableValue(ref: string, book: NameBook): string {
    return book.tables[ref] ?? ref;
}

/** A field as "Table › Field", by the table key and the field key or id. */
export function fieldValue(table: string, field: string, book: NameBook): string {
    return `${tableValue(table, book)} › ${book.fields[`${table}.${field}`] ?? field}`;
}
