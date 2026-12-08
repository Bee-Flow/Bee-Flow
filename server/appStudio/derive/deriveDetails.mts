/**
 * DETAILS TABLES: derived values that go into another table instead of fields of the row.
 *
 * A details table D of a table T is a table of the app itself with a single (not many) relation
 * field to T that is unique: at most one D row per T row. That shape alone makes a table a
 * details table; the model has no flag for it (detailsTablesOf finds them).
 *
 * A rule set of `T.deriveDetails` writes such a table:
 *
 *   { id: 'ds_ab12cd', destination: { kind: 'details', table: <D id>, link: <id of D's relation field to T> },
 *     rules: [ …the rules of table.derive, with targets that are fields of D… ] }
 *
 * The rules read the fields of T (also what T's own rules, `T.derive`, made of the row: those run
 * first) and write fields of D. Per T row the run gives one D row, written by an upsert keyed on
 * the link field (actionExecutor/upsertByKey.mts): created the first time, updated after, never a
 * second one. The link must delete the D row with its T row (`onDelete: 'cascade'`), so a details
 * row never outlives its row.
 *
 * What is checked (detailsSetErrors, run by the model validator over every table):
 *   - D is another table of the app with its own rows, and no two sets of T write the same D.
 *   - The link is a single relation of D to T, unique, with onDelete cascade.
 *   - A target is a field of D other than the link (the rules' own checks, deriveValidate.mts),
 *     not one D's mailbox import or D's own rules fill, and its key is not also a field of T
 *     (a rule reads and writes one row of names).
 *   - The sets of a table share the table's budgets of rules, patterns and code rules.
 */

import { createRequire } from 'node:module';
import {
    MAX_CODE_RULES, MAX_DERIVE_RULES, MAX_DETAILS_SETS, MAX_TABLE_PATTERNS,
    deriveTargets, hasStoredColumn, isObject, rulesOf,
    type DeriveField, type DeriveTable, type DetailsDestination, type Obj,
} from './deriveShape.mts';
import { codeRuleCount, hasOwnStorage, importReserved, ruleListErrors, type DeriveValidateCtx } from './deriveValidate.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };

const SET_ID = /^ds_[a-z0-9]{6,12}$/;
const SET_KEYS: readonly string[] = ['id', 'destination', 'rules'];
const DESTINATION_KEYS: readonly string[] = ['kind', 'table', 'link'];

export type DetailsTarget = {
    /** The details table. */
    table: DeriveTable;
    /** Its relation field to the parent table. */
    link: DeriveField;
};

const tablesOf = (model: Model): DeriveTable[] => (Array.isArray(model.tables) ? model.tables : []).filter(isObject) as unknown as DeriveTable[];
const fieldsOf = (t: DeriveTable): DeriveField[] => (Array.isArray(t.fields) ? t.fields : []).filter(isObject) as unknown as DeriveField[];

/** True when `field` makes its table a details table of `parent`: a single relation to it that is unique. */
export function isDetailsLink(field: DeriveField | undefined, parent: Pick<DeriveTable, 'id'>): boolean {
    return !!field && field.type === 'relation' && field.relation?.many !== true && field.relation?.table === parent.id && field.unique === true;
}

/** Every details table of `table` in the model, each with its link field (the first one when it has several). */
export function detailsTablesOf(model: Model, table: Pick<DeriveTable, 'id'>): DetailsTarget[] {
    const out: DetailsTarget[] = [];
    for (const t of tablesOf(model)) {
        if (t.id === table.id || !hasOwnStorage(t)) continue;
        const link = fieldsOf(t).find((f) => isDetailsLink(f, table));
        if (link) out.push({ table: t, link });
    }
    return out;
}

/** The details table a destination names and its link field (by id, or by key), or null when the model lacks either. */
export function detailsTargetOf(model: Model, destination: Pick<DetailsDestination, 'table' | 'link'>): DetailsTarget | null {
    const table = tablesOf(model).find((t) => t.id === destination.table);
    if (!table) return null;
    const fields = fieldsOf(table);
    const link = fields.find((f) => f.id === destination.link) || fields.find((f) => f.key === destination.link);
    return link ? { table, link } : null;
}

/** The fields of the details table a rule may write: its stored fields other than the link. */
export function writableFields(target: DetailsTarget): DeriveField[] {
    return fieldsOf(target.table).filter((f) => f !== target.link && hasStoredColumn(f));
}

/**
 * The table the rules of a details set run against: the parent's fields, then the fields of the
 * details table they may write (a key the parent has too stays the parent's). Without rules of
 * its own, so nothing reads it as the parent's rule list.
 */
export function workTableOf(parent: DeriveTable, target: DetailsTarget): DeriveTable {
    const own = fieldsOf(parent);
    const have = new Set(own.map((f) => f.key));
    const extra = writableFields(target).filter((f) => !have.has(f.key));
    return { id: parent.id, key: parent.key, name: parent.name, source: parent.source, fields: [...own, ...extra] };
}

// ── Checks ──────────────────────────────────────────────────────────────────

/** Why the link field cannot carry a details table, or null. */
function linkProblem(target: DetailsTarget, parent: DeriveTable): string | null {
    const { link } = target;
    const name = `"${link.key}" of table "${target.table.key}"`;
    if (link.type !== 'relation' || link.relation?.many === true || link.relation?.table !== parent.id) return `destination.link ${name} must be a single relation to this table`;
    if (link.unique !== true) return `destination.link ${name} must be unique: one details row per row`;
    if (link.relation?.onDelete !== 'cascade') return `destination.link ${name} must delete the details row with its row (relation.onDelete "cascade")`;
    return null;
}

/** The fields of D another writer fills: D's mailbox import, D's own rules. */
function reservedOf(target: DetailsTarget, connectors: unknown): Map<string, string> {
    const out = importReserved(target.table, connectors);
    for (const k of deriveTargets(rulesOf(target.table))) if (!out.has(k)) out.set(k, 'is filled by the details table\'s own derive rules');
    return out;
}

/** Patterns of a rule list, as the validator counts them. */
function patternCount(rules: unknown[]): number {
    let n = 0;
    for (const r of rules.filter(isObject)) {
        if (Array.isArray(r.patterns)) n += r.patterns.length;
        if (Array.isArray(r.cases)) for (const c of r.cases) if (isObject(c) && Array.isArray(c.patterns)) n += c.patterns.length;
        if (isObject(r.when) && r.when.op === 'matches') n += 1;
    }
    return n;
}

/** The details table a set's destination names, or why it names none that can take rules. */
function destinationOf(d: unknown, at: string, parent: DeriveTable, model: Model): { target: DetailsTarget | null; errors: string[] } {
    if (!isObject(d) || d.kind !== 'details' || Object.keys(d).some((k) => !DESTINATION_KEYS.includes(k))) {
        return { target: null, errors: [`${at}.destination must be { kind: "details", table: <table id>, link: <id of its relation field to this table> } (rules for fields of this table go in derive)`] };
    }
    const target = typeof d.table === 'string' && typeof d.link === 'string' ? detailsTargetOf(model, { table: d.table, link: d.link }) : null;
    if (!target) return { target: null, errors: [`${at}.destination must name a table of this app and its relation field to this table`] };
    if (target.table.id === parent.id) return { target: null, errors: [`${at}.destination.table must be another table than this one`] };
    if (!hasOwnStorage(target.table)) return { target: null, errors: [`${at}.destination.table "${target.table.key}" is a linked table; rules only write tables of the app itself`] };
    const link = linkProblem(target, parent);
    return link ? { target: null, errors: [`${at}.${link}`] } : { target, errors: [] };
}

/** What is wrong with the shape of one set (not its rules), as sentences; and its target when it has one. */
function setShapeErrors(set: unknown, at: string, parent: DeriveTable, model: Model): { errors: string[]; target: DetailsTarget | null } {
    if (!isObject(set)) return { errors: [`${at} must be { id, destination, rules }`], target: null };
    const errors: string[] = [];
    const unknown = Object.keys(set).filter((k) => !SET_KEYS.includes(k));
    if (unknown.length) errors.push(`${at} has unknown keys: ${unknown.join(', ')}`);
    if (typeof set.id !== 'string' || !SET_ID.test(set.id)) errors.push(`${at}.id must be ds_ followed by 6 to 12 lower-case letters or digits`);
    const destination = destinationOf(set.destination, at, parent, model);
    errors.push(...destination.errors);
    if (!Array.isArray(set.rules) || !set.rules.length || set.rules.length > MAX_DERIVE_RULES) errors.push(`${at}.rules must be a list of 1 to ${MAX_DERIVE_RULES} rules`);
    return { errors, target: errors.length ? null : destination.target };
}

/** Targets whose key is a field of both tables: a rule could not tell them apart. */
function clashErrors(rules: unknown[], target: DetailsTarget, parentKeys: Set<string>, at: string): string[] {
    const clash = new Set(writableFields(target).map((f) => f.key).filter((k) => parentKeys.has(k)));
    const out: string[] = [];
    rules.forEach((rule, i) => {
        if (!isObject(rule)) return;
        const keys = rule.kind === 'code' && Array.isArray(rule.targets) ? rule.targets : [rule.target];
        for (const k of keys) if (typeof k === 'string' && clash.has(k)) out.push(`${at}.rules[${i}]: target "${k}" is a field of this table and of the details table; give the details field another key`);
    });
    return out;
}

/** A rule that reads a field of the details table no earlier rule of the set filled: it would always read empty. */
function readErrors(rules: unknown[], target: DetailsTarget, parentKeys: Set<string>, at: string): string[] {
    const detailsOnly = new Set(writableFields(target).map((f) => f.key).filter((k) => !parentKeys.has(k)));
    const filled = new Set<string>();
    const out: string[] = [];
    rules.forEach((rule, i) => {
        if (!isObject(rule)) return;
        const reads = [rule.from, isObject(rule.when) ? rule.when.field : undefined].filter((k): k is string => typeof k === 'string');
        const bad = reads.find((k) => detailsOnly.has(k) && !filled.has(k));
        if (bad) out.push(`${at}.rules[${i}]: reads "${bad}", a field of the details table that no earlier rule of this set fills; rules read the fields of this table`);
        const keys = rule.kind === 'code' && Array.isArray(rule.targets) ? rule.targets : [rule.target];
        for (const k of keys) if (typeof k === 'string') filled.add(k);
    });
    return out;
}

/** Everything wrong with a table's `deriveDetails`, as sentences. Absent or null is fine. */
export function detailsSetErrors(table: DeriveTable, where: string, model: Model, context: DeriveValidateCtx = {}): string[] {
    const sets = table.deriveDetails;
    if (sets === undefined || sets === null) return [];
    const at = `${where}.deriveDetails`;
    if (!hasOwnStorage(table)) return [`${at}: only a table with its own rows takes derive rules`];
    if (!Array.isArray(sets) || sets.length > MAX_DETAILS_SETS) return [`${at} must be a list of at most ${MAX_DETAILS_SETS} rule sets`];
    const errors: string[] = [];
    const parentKeys = new Set(fieldsOf(table).map((f) => f.key));
    const seen = new Set<string>();
    const patterns = { count: patternCount(rulesOf(table)) };
    let code = codeRuleCount(rulesOf(table));
    sets.forEach((set, i) => {
        const where_ = `${at}[${i}]`;
        const shape = setShapeErrors(set, where_, table, model);
        errors.push(...shape.errors);
        if (isObject(set) && typeof set.id === 'string') {
            if (seen.has(`id:${set.id}`)) errors.push(`${where_}.id "${set.id}" is used twice`);
            seen.add(`id:${set.id}`);
        }
        if (!shape.target || !isObject(set)) return;
        if (seen.has(`table:${shape.target.table.id}`)) errors.push(`${where_}: another rule set already writes table "${shape.target.table.key}"`);
        seen.add(`table:${shape.target.table.id}`);
        const rules = set.rules as unknown[];
        const writable = writableFields(shape.target).map((f) => f.key).filter((k) => !parentKeys.has(k));
        errors.push(...clashErrors(rules, shape.target, parentKeys, where_), ...readErrors(rules, shape.target, parentKeys, where_));
        errors.push(...ruleListErrors(rules, `${where_}.rules`, {
            table: workTableOf(table, shape.target), targets: new Set(writable), targetsOf: `the details table "${shape.target.table.key}"`,
            reserved: reservedOf(shape.target, context.connectors), patterns,
        }, context));
        code += codeRuleCount(rules);
    });
    if (patterns.count > MAX_TABLE_PATTERNS) errors.push(`${at}: the rules of this table hold ${patterns.count} patterns; the most one table takes is ${MAX_TABLE_PATTERNS}`);
    if (code > MAX_CODE_RULES) errors.push(`${at}: the rules of this table hold more than ${MAX_CODE_RULES} code rules`);
    return errors;
}

// ── Writing ─────────────────────────────────────────────────────────────────

type Viewer = { id: string; role: string };
export type UpsertFn = (app: App, model: unknown, table: never, rows: Obj[], opts: { keyFields: string[]; viewer: Viewer; dryRun?: boolean }) => Promise<{ inserted: string[]; updated: number; unchanged: number; wouldInsert: number }>;
export type DetailsWriteDeps = { upsertRows?: UpsertFn };

/** One parent row's details: the parent's id and the values the set made for it. */
export type DetailsRow = { id: string; values: Obj };
export type DetailsWritten = { inserted: number; updated: number; unchanged: number };

function upsertOf(deps: DetailsWriteDeps): UpsertFn {
    return deps.upsertRows || ((...a) => (nodeRequire('../actionExecutor/upsertByKey.mts') as { upsertRowsByKey: UpsertFn }).upsertRowsByKey(...a));
}

/**
 * Write the details of `rows` into the details table: one row per parent, found by the link field
 * (created when missing, updated when a value differs, left alone when not). `targets` are the
 * fields the set writes; one a failed rule left out of a row is not written for it. A dry run
 * writes nothing and counts what would be written.
 */
export async function writeDetails(ctx: { app: App; model: Model }, target: DetailsTarget, rows: DetailsRow[], opts: { targets: string[]; dryRun?: boolean; deps?: DetailsWriteDeps }): Promise<DetailsWritten> {
    if (!rows.length) return { inserted: 0, updated: 0, unchanged: 0 };
    const linkKey = target.link.key;
    const records = rows.map((r) => {
        const out: Obj = { [linkKey]: r.id };
        // A target a failed rule left out of the row keeps what is stored (deriveCompile.mts keepAsCame).
        for (const k of opts.targets) if (Object.hasOwn(r.values, k)) out[k] = r.values[k];
        return out;
    });
    const res = await upsertOf(opts.deps || {})(ctx.app, ctx.model, target.table as never, records, {
        keyFields: [linkKey], viewer: { id: ctx.app.userId, role: 'owner' }, dryRun: opts.dryRun === true,
    });
    return { inserted: opts.dryRun ? res.wouldInsert : res.inserted.length, updated: res.updated, unchanged: res.unchanged };
}
