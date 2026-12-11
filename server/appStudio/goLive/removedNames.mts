/**
 * Names that must not silently disappear: a table, a field, a role, a screen, an action, the
 * public address of the app (its public page), a webhook address (a webhook trigger) and,
 * once code components exist, a component. Whatever existed at the last publication and is
 * gone from the candidate needs a reason, stored in studio_app_removed_names
 * (stores/studioApp/goLiveReports.mts); without one the go-live check stops.
 *
 * A name is the stable key a person or a caller outside the app relies on: the table and
 * field KEY (the data API and exports use those), the role key, the screen and action id.
 * Other parts add a kind through registerNameSource.
 */

import { actionsOf, fieldsOf, indexTables, isObject, listOf, tableKeyOf, textOf } from './defWalk.mts';
import { actionValue, emptyBook, fieldValue, tableValue } from './names.mts';
import type { NameBook } from './names.mts';
import { msg, say } from './say.mts';
import type { Msg, MsgValue, Said } from './say.mts';

export type NameKind = 'table' | 'field' | 'role' | 'screen' | 'action' | 'publicUrl' | 'webhook' | 'component' | string;
export type AppName = { kind: NameKind; name: string };
/**
 * `reason` is the text as given: a person's own words, or for a reason Bee Flow gives itself the
 * English of `reasonMsg`, which keeps it by key with its values so it reads in the reader's language.
 */
export type NameReason = { kind: string; name: string; reason: string; reasonMsg?: { key: string; values?: Record<string, unknown> } | null };

type NameSource = (def: unknown, model: unknown) => AppName[];
const SOURCES = new Map<string, NameSource>();

/** Another part adds the names of its own kind (code components). */
export function registerNameSource(kind: string, source: NameSource): void {
    SOURCES.set(kind, source);
}

function webhookIds(def: unknown): string[] {
    const triggers = isObject(def) ? listOf(def.triggers) : [];
    return triggers.filter((t) => isObject(t) && t.kind === 'webhook' && typeof t.id === 'string').map((t) => String((t as Record<string, unknown>).id));
}

/** The roles a version declares (the model's roles and the definition's), not every mention of one. */
function declaredRoles(def: unknown, model: unknown): string[] {
    const out = new Set<string>();
    for (const r of isObject(model) ? listOf(model.roles) : []) if (isObject(r) && textOf(r.key)) out.add(textOf(r.key));
    for (const r of isObject(def) ? listOf(def.roles) : []) if (isObject(r) && textOf(r.id)) out.add(textOf(r.id));
    return [...out].sort();
}

/** Every name one version of an app has. */
export function namesOf(def: unknown, model: unknown): AppName[] {
    const out: AppName[] = [];
    for (const t of indexTables(model).tables) {
        const table = tableKeyOf(t);
        out.push({ kind: 'table', name: table });
        for (const f of fieldsOf(t)) if (textOf(f.key)) out.push({ kind: 'field', name: `${table}.${textOf(f.key)}` });
    }
    for (const role of declaredRoles(def, model)) out.push({ kind: 'role', name: role });
    for (const s of isObject(def) ? listOf(def.screens) : []) if (isObject(s) && textOf(s.id)) out.push({ kind: 'screen', name: textOf(s.id) });
    for (const [id] of actionsOf(def)) out.push({ kind: 'action', name: id });
    if (isObject(def) && isObject(def.publicAccess)) out.push({ kind: 'publicUrl', name: 'public' });
    for (const id of webhookIds(def)) out.push({ kind: 'webhook', name: id });
    for (const source of SOURCES.values()) out.push(...source(def, model));
    return out;
}

const keyOf = (n: AppName): string => `${n.kind}:${n.name}`;

/**
 * The names of `before` that `after` no longer has. A field of a table that went as a whole is
 * left out: the table's own line says it.
 */
export function removedNames(before: AppName[], after: AppName[]): AppName[] {
    const now = new Set(after.map(keyOf));
    const gone = before.filter((n) => !now.has(keyOf(n)));
    const goneTables = new Set(gone.filter((n) => n.kind === 'table').map((n) => n.name));
    return gone.filter((n) => !(n.kind === 'field' && goneTables.has(n.name.split('.')[0])));
}

/** The removed names that have no reason yet. */
export function withoutReason(removed: AppName[], reasons: NameReason[]): AppName[] {
    const given = new Set(reasons.filter((r) => r.reason && r.reason.trim()).map((r) => `${r.kind}:${r.name}`));
    return removed.filter((n) => !given.has(keyOf(n)));
}

const KIND_WORDS: Record<string, string> = {
    table: 'table', field: 'field', role: 'role', screen: 'screen', action: 'action',
    publicUrl: 'public page', webhook: 'webhook address', component: 'component',
};

/** The sentence for one removed name. */
export function removedText(n: AppName): string {
    return removedSaid(n).text;
}

/** The name a person knows a removed part by, from the names of the version it was in. */
function shownName(n: AppName, book: NameBook): MsgValue {
    if (n.kind === 'table') return tableValue(n.name, book);
    if (n.kind === 'field') {
        const dot = n.name.indexOf('.');
        return dot > 0 ? fieldValue(n.name.slice(0, dot), n.name.slice(dot + 1), book) : n.name;
    }
    if (n.kind === 'role') return book.roles[n.name] ?? n.name;
    if (n.kind === 'screen') return book.screens[n.name] ?? msg('studio_golive.screen_unnamed');
    if (n.kind === 'action') return book.actions[n.name] ?? book.buttons[n.name] ?? book.described?.[n.name] ?? msg('studio_golive.action_unnamed');
    return n.name;
}

/** A removed web hook address by its trigger's name, else by the action it started; never by its id. */
function webhookThing(id: string, book: NameBook): Msg {
    if (book.triggers[id]) return msg('studio_golive.thing_webhook', { name: book.triggers[id] });
    const action = book.starts?.[id];
    return action ? msg('studio_golive.thing_webhook_of', { action: actionValue(action, book) }) : msg('studio_golive.thing_webhook_unnamed');
}

/** The sentence for one removed name, as a key with values (./say.mts). */
export function removedSaid(n: AppName, book: NameBook = emptyBook()): Said {
    if (n.kind === 'publicUrl') return say('studio_golive.removed_public_page');
    if (n.kind === 'webhook') return say('studio_golive.removed_name', { thing: webhookThing(n.name, book) });
    const kind = Object.hasOwn(KIND_WORDS, n.kind) ? n.kind : 'other';
    return say('studio_golive.removed_name', { thing: msg(`studio_golive.thing_${kind}`, { name: shownName(n, book) }) });
}
