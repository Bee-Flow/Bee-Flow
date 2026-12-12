/**
 * What the data model agent of a team run changed in the data model, read from the model before
 * and after its work (tables and fields are matched by their id, so a new name is a rename and not
 * a removal plus an addition).
 *
 *   modelChanges(before, after)   the renames, removals and additions
 *   contractLines(changes)        the sentences the other agents read: the plan's contract was
 *                                 written before the change and may still use an old name
 *   touchedTables(changes)        the tables that were made or changed, by name: what stays in the
 *                                 app when the agent did not finish (a table is made in the
 *                                 database when the agent makes it, and its rows with it)
 *
 * Pure: no database, no I/O.
 */

type Obj = Record<string, unknown>;

export interface ModelChanges {
    tablesAdded: string[];
    tablesRemoved: string[];
    tablesRenamed: Array<{ from: string; to: string }>;
    fieldsAdded: Array<{ table: string; field: string }>;
    fieldsRemoved: Array<{ table: string; field: string }>;
    fieldsRenamed: Array<{ table: string; from: string; to: string }>;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** What a table or a field is matched by: its id, or its key where it has none. */
const identity = (o: Obj): string => text(o.id) || `key:${text(o.key)}`;
const byIdentity = (items: Obj[]): Map<string, Obj> => new Map(items.map((o) => [identity(o), o]));
const tablesOf = (model: unknown): Obj[] => (isObj(model) ? list(model.tables) : []);

function fieldChanges(out: ModelChanges, table: string, before: Obj, after: Obj): void {
    const was = byIdentity(list(before.fields));
    const now = byIdentity(list(after.fields));
    for (const [id, field] of now) {
        const old = was.get(id);
        if (!old) out.fieldsAdded.push({ table, field: text(field.key) });
        else if (text(old.key) !== text(field.key)) out.fieldsRenamed.push({ table, from: text(old.key), to: text(field.key) });
    }
    for (const [id, field] of was) if (!now.has(id)) out.fieldsRemoved.push({ table, field: text(field.key) });
}

export function modelChanges(before: unknown, after: unknown): ModelChanges {
    const out: ModelChanges = { tablesAdded: [], tablesRemoved: [], tablesRenamed: [], fieldsAdded: [], fieldsRemoved: [], fieldsRenamed: [] };
    const was = byIdentity(tablesOf(before));
    const now = byIdentity(tablesOf(after));
    for (const [id, table] of now) {
        const old = was.get(id);
        const key = text(table.key);
        if (!old) { out.tablesAdded.push(key); continue; }
        if (text(old.key) !== key) out.tablesRenamed.push({ from: text(old.key), to: key });
        fieldChanges(out, key, old, table);
    }
    for (const [id, table] of was) if (!now.has(id)) out.tablesRemoved.push(text(table.key));
    return out;
}

/** The changes other agents must know of, as sentences: a name that is gone or is another one now. */
export function contractLines(c: ModelChanges): string[] {
    return [
        ...c.tablesRenamed.map((t) => `The table "${t.from}" is now called "${t.to}".`),
        ...c.tablesRemoved.map((t) => `The table "${t}" was removed.`),
        ...c.fieldsRenamed.map((f) => `The field "${f.from}" of the table "${f.table}" is now called "${f.to}".`),
        ...c.fieldsRemoved.map((f) => `The field "${f.field}" of the table "${f.table}" was removed.`),
    ];
}

/** The tables that were made or changed, by their key. */
export function touchedTables(c: ModelChanges): string[] {
    return [...new Set([
        ...c.tablesAdded, ...c.tablesRenamed.map((t) => t.to),
        ...c.fieldsAdded.map((f) => f.table), ...c.fieldsRenamed.map((f) => f.table), ...c.fieldsRemoved.map((f) => f.table),
    ])];
}
