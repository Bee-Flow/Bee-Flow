/**
 * Save the minimum execution contract with the data it protects. No editor
 * fixtures, connections, credentials or actor state go into the app database.
 */
import {
    category, fieldOf, owned, singleRelation, type Category, type Model, type Rule, type Table,
} from './schema.mts';

export type Projection = { key: string; fields: string[]; before: boolean };
export type Executable = Rule & { category?: Category; target?: string };
export type Policy = { version: number; tables: Record<string, Projection>; rules: Executable[] };

function project(out: Policy, table: Table | undefined, names: (string | undefined)[], before = false) {
    if (!table) throw Error('A rule refers to a table outside the app.');
    const use = out.tables[table.id] ??= { key: table.key, fields: [], before: false };
    if (before) use.before = true;
    for (const name of names) {
        if (name && !use.fields.includes(name)) use.fields.push(name);
    }
}

function compile(model: Model, out: Policy, rule: Rule): Executable {
    const t = owned(model, rule.tableId);
    if (!t) throw Error('A rule requires an app-owned table.');
    const { examples: _ignored, ...r } = rule;
    switch (r.kind) {
        case 'approval':
            project(out, t, [r.status, r.field], true);
            if (r.lines) project(out, owned(model, r.lines.tableId), [r.lines.relation, r.lines.field], true);
            break;
        case 'transition':
            project(out, t, [r.field], true);
            break;
        case 'total':
            project(out, t, [r.field, r.group]);
            break;
        case 'related': {
            const target = singleRelation(fieldOf(t, r.relation));
            project(out, owned(model, target), [r.relatedField]);
            project(out, t, [r.relation, r.field]);
            return { ...r, target, category: category(fieldOf(t, r.field)) };
        }
        case 'check':
            project(out, t, [r.field, r.otherField]);
            return { ...r, category: category(fieldOf(t, r.field)) };
    }
    return r;
}

export function compilePolicy(model: Model, rules: Rule[], version = 0): Policy {
    const out: Policy = { version, tables: Object.create(null), rules: [] };
    out.rules = rules.map(r => compile(model, out, r));
    return out;
}

/** All identifiers come from stored, validated model keys. Check again at the database boundary. */
export function identifier(name: string) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw Error('Invalid business rule column.');
    return '"' + name + '"';
}

export function tableIdentifier(key: string, schema?: string) {
    // The restore guard uses the core client's search path, so qualify app tables there.
    const prefix = schema ? '"' + schema.replaceAll('"', '""') + '".' : '';
    return prefix + identifier(key);
}

export function reads(policy: Policy, before: boolean, schema?: string) {
    const tables = Object.entries(policy.tables).filter(([, p]) => !before || p.before);
    return tables.map(([id, p]) => ({
        id, sql: 'SELECT id, updated_at, ' + p.fields.map(identifier).join(', ') + ' FROM ' + tableIdentifier(p.key, schema),
    }));
}
