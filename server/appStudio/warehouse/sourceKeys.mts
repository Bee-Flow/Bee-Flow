/**
 * The keys a source's columns get in a raw table: lower_snake_case, the way a field key is written.
 * A file's header ("Unit price (€)") and a REST or integration answer's property names
 * ("orderId", "Order-Date") go through the same rule, so the columns an inspection proposes, the
 * rows a trial maps and the rows a load writes name every column alike:
 *
 *   - a word boundary inside camelCase becomes an underscore ("orderId" → "order_id")
 *   - accents go, every other run of characters that is not a letter or digit becomes "_"
 *   - a name that does not start with a letter gets "col_" in front ("2024" → "col_2024"),
 *     an empty one is "col_<n>" (its position from 1)
 *   - a name the table keeps for itself (a system column such as "id" or "created_at", or a
 *     prefix the database reserves) gets "source_" in front ("id" → "source_id"): the column is
 *     kept under that name, and the reader says which ones it renamed (`renamed`) so the wizard
 *     can tell the owner
 *   - a second column with the same key gets "_2", a third "_3", in the order they first appear
 *
 * Pure: no imports.
 */

type Obj = Record<string, unknown>;

/** A column the reader renamed because its name is the table's own. */
export type Renamed = { from: string; to: string };

const KEY_MAX = 60;
/** The columns every table has (core/dataEngine/dataModel/vocabulary.js SYSTEM_COLUMNS) and the prefixes the engines keep. */
const SYSTEM_COLUMNS: ReadonlySet<string> = new Set(['id', 'created_at', 'updated_at', 'created_by', 'org_id']);
const RESERVED_PREFIXES: readonly string[] = ['pg_', 'sqlite_', 'pragma_'];

/** True for a key a raw table cannot give a column: a system column, or a reserved prefix. */
export function isTablesOwnKey(key: string): boolean {
    return SYSTEM_COLUMNS.has(key) || RESERVED_PREFIXES.some((p) => key.startsWith(p));
}

/** One name as a key, without making it unique (`position` names an empty one). */
export function keyOfName(name: string, position: number): string {
    const key = plainKeyOf(name, position);
    return isTablesOwnKey(key) ? `source_${key}`.slice(0, KEY_MAX) : key;
}

/** The key a name spells, before a name the table keeps for itself is renamed. */
function plainKeyOf(name: string, position: number): string {
    let key = name
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, KEY_MAX);
    if (!key || !/^[a-z]/.test(key)) key = key ? `col_${key}` : `col_${position}`;
    return key;
}

/** The names of `names` that the table keeps for itself, with the key each got (`keys`: uniqueKeys of them). */
export function renamedOf(names: readonly string[], keys: readonly string[]): Renamed[] {
    return names.flatMap((name, i) => (isTablesOwnKey(plainKeyOf(name, i + 1)) && keys[i] ? [{ from: name, to: keys[i] }] : []));
}

/** Names in order as unique keys. */
export function uniqueKeys(names: readonly string[]): string[] {
    const used = new Set<string>();
    return names.map((name, i) => {
        const key = keyOfName(name, i + 1);
        let unique = key;
        for (let n = 2; used.has(unique); n += 1) unique = `${key}_${n}`;
        used.add(unique);
        return unique;
    });
}

/**
 * A function that renames the properties of a source's rows to their keys. It remembers every name
 * it has seen, so the rows of all pages of one read get the same keys. A property whose name starts
 * with "_bf_" is the warehouse's own and keeps its name.
 */
export function rowKeyRenamer(): ((row: Obj) => Obj) & { renamed: () => Renamed[] } {
    const keyOf = new Map<string, string>();
    const used = new Set<string>();
    const renamed: Renamed[] = [];
    const name = (prop: string): string => {
        const known = keyOf.get(prop);
        if (known) return known;
        const key = prop.startsWith('_bf_') ? prop : keyOfName(prop, keyOf.size + 1);
        let unique = key;
        for (let n = 2; used.has(unique); n += 1) unique = `${key}_${n}`;
        used.add(unique);
        keyOf.set(prop, unique);
        if (!prop.startsWith('_bf_') && isTablesOwnKey(plainKeyOf(prop, keyOf.size))) renamed.push({ from: prop, to: unique });
        return unique;
    };
    const rename = (row: Obj): Obj => {
        const out: Obj = {};
        for (const [prop, v] of Object.entries(row)) out[name(prop)] = v;
        return out;
    };
    return Object.assign(rename, { renamed: () => [...renamed] });
}
