/** The same field list drives the inspector and the checks on assistant edits,
 * publication and recovery. No row contents are needed to validate a connection. */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const object = (v: unknown) => isObj(v) ? v : {};
const list = (v: unknown) => Array.isArray(v) ? v.filter(isObj) : [];
const scalarTypes: Readonly<Record<string, string>> = Object.freeze({
    int: 'number', stringList: 'string[]', variable: 'json', enum: 'string', url: 'string', icon: 'string', markdown: 'string',
});
const tableTypes: Readonly<Record<string, string>> = Object.freeze({
    text: 'string', richtext: 'string', select: 'string', user: 'string', relation: 'string',
    number: 'number', autonumber: 'number', rollup: 'number',
    bool: 'boolean', date: 'date', datetime: 'date', multiselect: 'string[]',
});

export function tableFieldType(field: Obj) {
    if (field.type === 'relation' && object(field.relation).many === true) return 'string[]';
    const key = String(field.type);
    return Object.hasOwn(tableTypes, key) ? tableTypes[key] : 'json';
}

type Field = { value: string; label: string; types: string[] };
export type Sources = { fields: Map<string, Field>; openRows: boolean };

function add(fields: Sources['fields'], value: string, type: string, label: string) {
    const current = fields.get(value);
    if (!current) fields.set(value, { value, label, types: [type] });
    else if (!current.types.includes(type)) current.types.push(type);
}

function addRowFields(fields: Sources['fields'], shape: Obj, model: unknown) {
    if (isObj(shape.fields)) {
        for (const [key, type] of Object.entries(shape.fields)) {
            if (key !== 'id') add(fields, 'item.' + key, String(type), key);
        }
        return true;
    }
    if (typeof shape.table !== 'string' || model === undefined) return false;
    const table = list(object(model).tables).find(t => t.id === shape.table || t.key === shape.table);
    for (const field of list(table?.fields)) {
        if (typeof field.key !== 'string' || field.key === 'id') continue;
        add(fields, 'item.' + field.key, tableFieldType(field), String(field.name || field.key));
    }
    for (const key of ['created_at', 'updated_at']) {
        if (!fields.has('item.' + key)) add(fields, 'item.' + key, 'string', key);
    }
    return true;
}

export function visualSources(decl: Obj, model?: unknown): Sources {
    const fields = new Map<string, Field>();
    const props = object(decl.props);
    for (const [key, value] of Object.entries(props)) {
        const prop = object(value);
        if (prop.type === 'binding') continue;
        const raw = String(prop.type || 'json');
        add(fields, 'props.' + key, Object.hasOwn(scalarTypes, raw) ? scalarTypes[raw] : raw, String(prop.label || key));
    }
    const members = [...Object.values(props), ...Object.values(object(decl.queries))].map(object);
    const rows = members.filter(member => member.type === 'binding' || isObj(member.shape));
    add(fields, 'item.id', 'string', 'id');
    let openRows = !rows.length;
    for (const row of rows) {
        if (!addRowFields(fields, object(row.shape), model)) openRows = true;
    }
    return { fields, openRows };
}

/** A date travels as text. Unknown JSON and derived lists are checked again
 * against the actual value at activation, including after a sort or filter. */
export function canSupply(types: readonly string[], expected?: string) {
    if (!expected || expected === 'json' || types.includes('json')) return true;
    return types.some(t => t === expected || ([t, expected].every(k => k === 'date' || k === 'string')));
}

export function knownSource(sources: Sources, path: string, expected?: string) {
    const [scope, key, ...nested] = path.split('.');
    const field = sources.fields.get(scope + '.' + key);
    if (!field) return scope === 'item' && sources.openRows;
    if (nested.length) return field.types.includes('json');
    return canSupply(field.types, expected);
}
