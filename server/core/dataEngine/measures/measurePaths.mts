/**
 * Paths of measures: a field of the fact table (`status`) or a field reached through relations
 * (`customer.region`, `customer.country.name`), at most STUDIO_MEASURE_MAX_PATH_HOPS relations long.
 *
 * Every hop is many-to-one (a plain relation field, never a many relation) and reads its table
 * through a derived table under THAT table's own access predicate, joined on the primary key:
 *
 *   LEFT JOIN (SELECT "id" AS "__rid", <next key or value> AS "__rv" FROM "<target>"
 *              WHERE (<target access>)) AS "__p0" ON "__p0"."__rid" = "<fact>"."<fk>"
 *
 * A row whose related record the viewer may not read keeps counting (the row itself is visible)
 * and lands in the empty group; the value never leaves the derived table. The join is on the
 * primary key, so it never multiplies rows. A field hidden from the viewer's role on any table of
 * the path (column rights) is refused as an unknown field, like everywhere else in the compiler.
 *
 * A LINK OF A MODEL TABLE (`relation.on`, modelTableValidate.mts) holds the target's business key,
 * not its id: the derived table is keyed on that field (as text, the type of the link column),
 * and on one row per key (DISTINCT ON) unless the key is a declared key of the target, so a key
 * that repeats never multiplies rows either. A split (`groupSql`) over a path that crosses such a
 * link puts the rows that find no row there, or carry no key, under UNKNOWN_MEMBER (a text value;
 * a number or date keeps the empty group): totals keep agreeing with the fact table.
 *
 * A TABLE IN BETWEEN and AS IT WAS THEN: measurePairs.mts.
 *
 * `walkPath` is the structure alone (for the validator and the access rule); `PathJoins` compiles
 * the joins of one query, each path prefix once.
 */

import { createRequire } from 'node:module';

import { bridgeHop, historyColumns, historyJoinSql, linkKeyOf, matchedKey, pairsJoinSql } from './measurePairs.mts';

const nodeRequire = createRequire(import.meta.url);

export type Field = { id?: string; key?: string; type?: string; relation?: { table?: string; many?: boolean; on?: string } | null;computed?: { stored?: boolean; type?: unknown } | null; access?: unknown; indexed?: unknown; indexReason?: unknown };
export type Table = { id?: string; key?: string; name?: string; fields?: Field[]; source?: unknown; layer?: unknown; access?: unknown; keys?: unknown; bridge?: unknown; history?: unknown };
export type Model = { tables?: unknown; measures?: unknown; roles?: unknown };
export type AccessFilter = { where: string; params: unknown[]; columns?: unknown };
export type Who = { role: unknown; viewer: unknown };

const core = nodeRequire('../queryCompilerCore') as {
    CompileError: new (message: string) => Error;
    qi(name: string): string;
    fieldMap(tableMeta: Table): Map<string, Field>;
    resolveColumn(tableMeta: Table, fieldName: unknown, fm?: Map<string, Field>): string;
};
const access = nodeRequire('../accessFilter') as {
    canRead(table: Table, role: unknown): boolean;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): AccessFilter;
};
const { scopeColumns } = nodeRequire('../columnRights.mts') as {
    scopeColumns<T extends Table>(tableMeta: T, accessFilter: unknown): { tableMeta: T; hidden: ReadonlySet<string> | null };
};

const { qi, CompileError } = core;

export function tablesOf(model: Model | null | undefined): Table[] {
    return (model && Array.isArray(model.tables) ? model.tables : []).filter((t): t is Table => !!t && typeof t === 'object');
}

export function findTable(model: Model | null | undefined, ref: unknown): Table | null {
    if (typeof ref !== 'string' || !ref) return null;
    return tablesOf(model).find((t) => t.id === ref || t.key === ref) || null;
}

/** One name per table, whether a measure names it by id or by key: its id (its key without one), or null. */
export function tableIdentity(model: Model | null | undefined, ref: unknown): string | null {
    const table = findTable(model, ref);
    return table ? String(table.id ?? table.key) : null;
}

/** Does a base measure answer a date (min or max of a date field) rather than a number? */
export function answersDate(model: Model, m: { table?: unknown; agg?: { fn?: unknown; field?: unknown } | null }): boolean {
    const agg = m.agg && typeof m.agg === 'object' ? m.agg : null;
    if (!agg || (agg.fn !== 'min' && agg.fn !== 'max') || typeof agg.field !== 'string') return false;
    const table = findTable(model, m.table);
    const walked = table ? walkPath(model, table, agg.field, 0) : null;
    return !!walked && !('error' in walked) && valueKind(walked.field) === 'date';
}

/** Why a measure may not read this table, or null: it keeps its rows in the app's own storage and is no raw table. */
export function tableRefusal(table: Table): string | null {
    if (table.layer === 'raw') return `"${table.key}" is a raw table: a measure never reads a raw table; make a model table from it and measure that`;
    if (table.source !== undefined && table.source !== null) return `"${table.key}" is a linked table: a measure reads a table of the app's own storage`;
    return null;
}

/** `reverse`: a hop backwards into a table in between, over its link to `from` (`field` is that link). */
export type Hop = { from: Table; field: Field; to: Table; reverse?: true };

export { bridgeHop, linkKeyOf };
export type WalkedPath = { hops: Hop[]; table: Table; field: Field };

/** The columns every table has, as fields: a measure may order or split by when a row was made. */
const SYSTEM_FIELDS: Readonly<Record<string, Field>> = Object.freeze({
    id: { key: 'id', type: 'text' },
    created_at: { key: 'created_at', type: 'datetime' },
    updated_at: { key: 'updated_at', type: 'datetime' },
    created_by: { key: 'created_by', type: 'text' },
});

const fieldOf = (table: Table, key: string): Field | undefined =>
    (Array.isArray(table.fields) ? table.fields : []).find((f) => f && f.key === key) ?? (Object.hasOwn(SYSTEM_FIELDS, key) ? SYSTEM_FIELDS[key] : undefined);

/** Why a field has no column to read, or null. */
function columnlessWhy(field: Field): string | null {
    if (field.type === 'computed' && !(field.computed && field.computed.stored === true)) return 'is a read-time computed field and has no column';
    if (['lookup', 'rollup'].includes(String(field.type)) || (field.type === 'relation' && field.relation?.many === true)) return `is a ${field.type} field and has no column`;
    return null;
}

/**
 * The hops a path may take where its length is no question any more: the save and the compiler
 * hold the limit (STUDIO_MEASURE_MAX_PATH_HOPS), and a reader that judges a path already saved
 * walks it as long as it is written. Bounded all the same, so a model with a cycle of relations
 * cannot walk for ever.
 */
export const ANY_HOPS = 64;

/** One hop of a path from `current`: a single relation, or backwards into a table in between; or why not. */
function hopOf(model: Model, current: Table, part: string, path: string): Hop | { error: string } {
    const field = fieldOf(current, part);
    const bridged = field ? null : bridgeHop(model, current, part);
    if (bridged) return { from: current, field: bridged.field, to: bridged.bridge, reverse: true };
    if (!field || field.type !== 'relation' || !field.relation || field.relation.many === true) {
        return { error: `"${part}" in "${path}" is no single relation of "${current.key}"` };
    }
    const target = findTable(model, field.relation.table);
    if (!target) return { error: `relation "${part}" in "${path}" points at no table of this app` };
    const refused = tableRefusal(target);
    return refused ? { error: refused } : { from: current, field, to: target };
}

/**
 * The relations and the final field of `path` from `table`, or an error sentence. The final
 * field must have a column (no read-time computed field, no lookup or many relation).
 */
export function walkPath(model: Model, table: Table, path: unknown, maxHops: number): WalkedPath | { error: string } {
    if (typeof path !== 'string' || !path) return { error: 'a path is a non-empty text' };
    const parts = path.split('.');
    if (parts.some((p) => !p)) return { error: `"${path}" is not a path` };
    if (parts.length - 1 > maxHops) return { error: `"${path}" follows ${parts.length - 1} relations; a path follows at most ${maxHops}` };
    const hops: Hop[] = [];
    let current = table;
    for (const part of parts.slice(0, -1)) {
        const hop = hopOf(model, current, part, path);
        if ('error' in hop) return hop;
        hops.push(hop);
        current = hop.to;
    }
    const last = parts[parts.length - 1];
    const field = fieldOf(current, last);
    if (!field) return { error: `"${last}" in "${path}" is no field of "${current.key}"` };
    const columnless = columnlessWhy(field);
    return columnless ? { error: `"${path}" ${columnless}` } : { hops, table: current, field };
}

/** What a column holds, as a measure reads it: a number, a date (or date-time), true/false, or text. */
export type ValueKind = 'number' | 'date' | 'bool' | 'text';

export function valueKind(field: Field): ValueKind {
    if (field.type === 'number' || field.type === 'autonumber') return 'number';
    if (field.type === 'computed') return field.computed && (field.computed.type === 'number' || field.computed.type === 'integer') ? 'number' : 'text';
    if (field.type === 'date' || field.type === 'datetime') return 'date';
    if (field.type === 'bool') return 'bool';
    return 'text';
}

const DATE_CHARS = new Set('0123456789-:.TZ+ ');

/** A date as text: 2026-01-31, or with a time; plain string checks, no pattern over request text. */
function isDateText(text: string): boolean {
    if (text.length < 10 || text.length > 35 || text[4] !== '-' || text[7] !== '-') return false;
    for (const ch of text) if (!DATE_CHARS.has(ch)) return false;
    return !Number.isNaN(Date.parse(text));
}

/**
 * A filter value as the column of `field` compares it, or why it cannot be: a number column takes
 * a number (or a text that is one), a date column a date as text (2026-01-31, or with a time), a
 * true/false column true or false (or that text), a text column any text, number or true/false.
 * The database never sees a value its column cannot compare.
 */
export function filterValue(field: Field, value: unknown): { value: unknown } | { error: string } {
    const kind = valueKind(field);
    const shown = JSON.stringify(value);
    if (kind === 'number') {
        const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
        return Number.isFinite(n) ? { value: n } : { error: `"${String(field.key)}" holds numbers; ${shown} is no number` };
    }
    if (kind === 'date') {
        return typeof value === 'string' && isDateText(value.trim())
            ? { value: value.trim() }
            : { error: `"${String(field.key)}" holds dates; ${shown} is no date such as 2026-01-31` };
    }
    if (kind === 'bool') {
        if (typeof value === 'boolean') return { value };
        if (value === 'true' || value === 'false') return { value: value === 'true' };
        return { error: `"${String(field.key)}" holds true or false; ${shown} is neither` };
    }
    return ['string', 'number', 'boolean'].includes(typeof value) ? { value: String(value) } : { error: `the value for "${String(field.key)}" is a text, a number or true/false` };
}

/** The group a split puts the rows under that a link of a model table finds no row for. */
export const UNKNOWN_MEMBER = '(unknown)';

/** The SQL a derived table is keyed on, and whether it needs one row per key (see the header). */
function linkKeySql(target: Table, on: string | null): { sql: string; distinct: boolean } {
    if (!on) return { sql: qi('id'), distinct: false };
    const field = fieldOf(target, on);
    if (!field || columnlessWhy(field)) throw new CompileError(`a link points at "${on}", which is no stored field of "${String(target.key)}"`);
    const col = valueKind(field) === 'text' ? qi(on) : `CAST(${qi(on)} AS TEXT)`;
    const keyed = Array.isArray(target.keys) && target.keys.some((k) => Array.isArray(k) && k.length === 1 && k[0] === on);
    return { sql: col, distinct: !keyed };
}

/** One scoped table of a query: as the role reads it, with the predicate it is read under. */
type Scoped = { table: Table; filter: AccessFilter; fm: Map<string, Field> };

/**
 * The joins of one query: the fact table under its alias and every path it reads, each prefix
 * once, in the order they were first asked for. `columnSql(path)` answers the SQL of a path's
 * value; `joinSql()` the joins with their parameters, in that order.
 */
export class PathJoins {
    private readonly model: Model;
    private readonly who: Who;
    private readonly maxHops: number;
    private readonly fact: Scoped;
    private readonly joins: { sql: string; params: unknown[] }[] = [];
    /** prefix ("customer", "customer.country") → the alias of its derived table. */
    private readonly aliases = new Map<string, string>();
    /** path → the alias of its last derived table, for a path that crosses a link of a model table. */
    private readonly linked = new Map<string, string>();
    /** Every table the query reads, by key (the fact table first). */
    readonly tablesRead: string[];
    /** True once a path crossed a table in between: a fact row may come back once per pair (the header). */
    crossesBridge = false;
    /** The SQL of the fact row's date when a changing value is read as it was then (the header), else null. */
    private asOf: string | null = null;

    constructor(model: Model, fact: Table, factFilter: AccessFilter, who: Who, maxHops: number) {
        this.model = model;
        this.who = who;
        this.maxHops = maxHops;
        const scoped = scopeColumns(fact, factFilter).tableMeta;
        this.fact = { table: scoped, filter: factFilter, fm: core.fieldMap(scoped) };
        this.tablesRead = [String(fact.key)];
    }

    /** The fact table as the role reads it. */
    get factTable(): Table { return this.fact.table; }

    /** Read a column that keeps history as it was on the fact row's date (`dateSql`); before any path is read. */
    useHistory(dateSql: string): void {
        this.asOf = dateSql;
    }

    /** The SQL of a plain field of the fact table (refused as unknown when hidden or absent). */
    fieldSql(key: unknown): string {
        return `${qi(String(this.fact.table.key))}.${core.resolveColumn(this.fact.table, key, this.fact.fm)}`;
    }

    /** The field a path ends in (its structure only: columnSql decides whether the role may read it). */
    fieldAt(path: string): Field | null {
        const walked = walkPath(this.model, this.fact.table, path, this.maxHops);
        return 'error' in walked ? null : walked.field;
    }

    /** The SQL of a path's value: a plain field, or the value column of its last derived table. */
    columnSql(path: string): string {
        const parts = path.split('.');
        if (parts.length === 1) return this.fieldSql(parts[0]);
        if (parts.length - 1 > this.maxHops) throw new CompileError(`"${path}" follows ${parts.length - 1} relations; a path follows at most ${this.maxHops}`);
        let current: Scoped = this.fact;
        let fromSql = '';
        let crossesLink = false;
        let alias = '';
        for (let i = 0; i < parts.length - 1; i += 1) {
            const joined = this.joinHop(parts, i, current, fromSql);
            crossesLink ||= joined.link;
            alias = joined.alias;
            fromSql = `${alias}.${qi('__rv')}`;
            current = joined.scoped;
        }
        if (crossesLink) this.linked.set(path, alias);
        return fromSql;
    }

    /** The join of hop `i` of a path from `current` (whose value is `fromSql` after the first hop): its alias, its table, whether it crosses a link of a model table. */
    private joinHop(parts: string[], i: number, current: Scoped, fromSql: string): { alias: string; scoped: Scoped; link: boolean } {
        const part = parts[i];
        const { field, target, reverse } = this.hop(current, part, parts.join('.'));
        // Backwards into a table in between, the key is the column of this table its link matches on.
        const plainFk = i === 0 ? this.fieldSql(reverse ? matchedKey(field) : part) : fromSql;
        const scoped = this.scope(target);
        const valueKey = parts[i + 1];
        const on = reverse ? matchedKey(field) : linkKeyOf(field);
        if (reverse) this.crossesBridge = true;
        // The next hop goes backwards into a table in between: this table gives the column that link matches on.
        const ahead = scoped.fm.has(valueKey) ? null : bridgeHop(this.model, scoped.table, valueKey);
        const history = i === parts.length - 2 && !reverse && this.asOf !== null && historyColumns(target).includes(valueKey);
        const alias = this.joinOf(parts.slice(0, i + 2).join('.'), target, scoped, on, {
            valueSql: core.resolveColumn(scoped.table, ahead ? matchedKey(ahead.field) : valueKey, scoped.fm),
            // A link column may still hold its recipe's number until the next refresh writes it as text.
            fkSql: on ? `CAST(${plainFk} AS TEXT)` : plainFk,
            ...(reverse ? { pairsOn: core.resolveColumn(scoped.table, String(field.key), scoped.fm) } : {}),
            ...(history ? { history: true } : {}),
        });
        return { alias, scoped, link: on !== null };
    }

    /** One step of a path: the single relation it follows and the table it reaches (refused otherwise). */
    private hop(current: Scoped, part: string, path: string): { field: Field; target: Table; reverse?: true } {
        const field = current.fm.get(part);
        const bridged = field ? null : bridgeHop(this.model, current.table, part);
        if (bridged) {
            const refusedBridge = tableRefusal(bridged.bridge);
            if (refusedBridge) throw new CompileError(refusedBridge);
            return { field: bridged.field, target: bridged.bridge, reverse: true };
        }
        if (!field) throw new CompileError(`unknown field: ${part}`);
        if (field.type !== 'relation' || !field.relation || field.relation.many === true) {
            throw new CompileError(`"${part}" in "${path}" is no single relation`);
        }
        const target = findTable(this.model, field.relation.table);
        if (!target) throw new CompileError(`relation "${part}" points at no table of this app`);
        const refused = tableRefusal(target);
        if (refused) throw new CompileError(refused);
        return { field, target };
    }

    /** The alias of the join of a path prefix, the join added the first time the prefix is read. */
    private joinOf(prefix: string, target: Table, scoped: Scoped, on: string | null, sql: { valueSql: string; fkSql: string; pairsOn?: string; history?: true }): string {
        const known = this.aliases.get(prefix);
        if (known) return known;
        const alias = qi(`__p${this.joins.length}`);
        this.aliases.set(prefix, alias);
        if (sql.pairsOn || sql.history) {
            this.joins.push(sql.pairsOn
                ? pairsJoinSql(String(target.key), scoped.filter, alias, { ...sql, pairsOn: sql.pairsOn })
                : historyJoinSql({ id: String(target.id), keySql: linkKeySql(target, on).sql }, this.asOf as string, scoped.filter, alias, sql));
            if (!this.tablesRead.includes(String(target.key))) this.tablesRead.push(String(target.key));
            return alias;
        }
        const key = linkKeySql(target, on);
        const one = key.distinct ? `DISTINCT ON (${key.sql}) ` : '';
        const order = key.distinct ? ` ORDER BY ${key.sql}` : '';
        this.joins.push({
            sql: `LEFT JOIN (SELECT ${one}${key.sql} AS ${qi('__rid')}, ${sql.valueSql} AS ${qi('__rv')} FROM ${qi(String(target.key))} WHERE (${scoped.filter.where})${order}) AS ${alias} ON ${alias}.${qi('__rid')} = ${sql.fkSql}`,
            params: [...scoped.filter.params],
        });
        if (!this.tablesRead.includes(String(target.key))) this.tablesRead.push(String(target.key));
        return alias;
    }

    /**
     * The SQL of a path to split by: its value, and UNKNOWN_MEMBER for the rows a link of a model
     * table along it finds no row for (the header). A path without such a link is its value.
     */
    groupSql(path: string): string {
        const sql = this.columnSql(path);
        const alias = this.linked.get(path);
        const field = alias ? this.fieldAt(path) : null;
        if (!alias || !field || valueKind(field) !== 'text') return sql;
        return `CASE WHEN ${alias}.${qi('__rid')} IS NULL THEN '${UNKNOWN_MEMBER}' ELSE ${sql} END`;
    }

    /** A table of a path as the viewer reads it; a table the role may not read reads no row. */
    private scope(target: Table): Scoped {
        const filter: AccessFilter = access.canRead(target, this.who.role)
            ? access.compileAccessFilter(target, this.who.role, this.who.viewer, 'read', { dialect: 'pg' })
            : { where: '1=0', params: [] };
        const scoped = filter.where === '1=0' ? target : scopeColumns(target, filter).tableMeta;
        return { table: scoped, filter, fm: core.fieldMap(scoped) };
    }

    /** The joins, in the order the SQL holds them. */
    joinSql(): { sql: string; params: unknown[] } {
        return { sql: this.joins.map((j) => j.sql).join(' '), params: this.joins.flatMap((j) => j.params) };
    }
}
