/**
 * The types app code is checked against: the one generator of them on this server. Other parts
 * of App Studio hand it what they know (a block's inputs and events, the app's data model);
 * nothing else writes a declaration file for app code.
 *
 *   reactBlockEnvTypes({ inputs, events, dataModel }) -> the text of `beeflow-env.d.ts`
 *
 * For a react_block it declares, as globals the block's own file can use without an import:
 *
 *   type BfJson                  any JSON value
 *   interface BfRow_<table key>  one row of a table the inputs read: `id`, then every field
 *   type BlockEventName          the block's declared event names ('pick' | 'select'; never
 *                                when it declares none)
 *   interface BlockProps         one key per input, typed from its binding, plus `emit`
 *
 * What an input is, from its binding (agent-hub …/runtime/resolveBinding.ts, then jsonSafe):
 *   static          the type of its value (string, number, boolean; JSON otherwise)
 *   records         BfRow_<table>[] | null (null until the rows are there)
 *   record          BfRow_<table> | null; with `path` or `pick`: BfJson
 *   measures        one measure without `by`: its number (a date as text); otherwise its rows,
 *                   a column per group and per measure (measureEnvTypes.mts); with `pick`: BfJson
 *   anything else   BfJson (formula, dataset, aggregate, connector, action result)
 *
 * A field is `<type> | null`. A field with read rights per role (`access.read`) is optional:
 * a viewer outside those roles gets the row without it. The model is the only source of a
 * row type; a table the model does not have gives BfJson rows.
 */

import { projectWiring, studioTypes } from './studioTypes.mts';
import { OPERATION_TYPES } from './operationTypes.mts';
import { measuresInputType } from './measureEnvTypes.mts';

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A name that is a plain identifier, so it can be a key and part of a type name as it is. */
function isIdentifier(name: string): boolean {
    if (!name || name.length > 80) return false;
    for (let i = 0; i < name.length; i += 1) {
        const ch = name[i];
        const letter = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
        if (!letter && !(i > 0 && ch >= '0' && ch <= '9')) return false;
    }
    return true;
}

/** A key of a type literal: as it is when it is an identifier, quoted otherwise. */
function propKey(name: string): string {
    return isIdentifier(name) ? name : JSON.stringify(name);
}

const FIELD_TS: Readonly<Record<string, string>> = Object.freeze({
    text: 'string', richtext: 'string', select: 'string', date: 'string', datetime: 'string', user: 'string',
    number: 'number', autonumber: 'number', rollup: 'number',
    bool: 'boolean',
    multiselect: 'string[]',
    relation: 'string | string[]',
});

function fieldType(field: Json): string {
    if (field.type === 'relation' && isObject(field.relation)) return field.relation.many === true ? 'string[]' : 'string';
    return FIELD_TS[String(field.type)] || 'BfJson';
}

function tablesOf(dataModel: unknown): Json[] {
    return isObject(dataModel) && Array.isArray(dataModel.tables) ? dataModel.tables.filter(isObject) : [];
}

function tableById(dataModel: unknown, tableId: unknown): Json | null {
    return tablesOf(dataModel).find((t) => t.id === tableId || t.key === tableId) || null;
}

/** The type name of a table's row: `BfRow_<key>` with every character a name cannot have as `_`. */
function rowTypeName(table: Json): string {
    const key = String(table.key || table.id || 'table');
    let out = '';
    for (const ch of key) out += isIdentifier(`a${ch}`) ? ch : '_';
    return `BfRow_${out}`;
}

function rowInterface(table: Json): string {
    const lines = ['    id: string;'];
    const fields = Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    for (const field of fields) {
        const key = typeof field.key === 'string' ? field.key : '';
        if (!key || key === 'id') continue;
        const access = isObject(field.access) ? field.access : null;
        const limited = Boolean(access && access.read !== undefined);
        lines.push(`    ${propKey(key)}${limited ? '?' : ''}: ${fieldType(field)} | null;`);
    }
    // The records endpoints return these server stamps. Mock rows and projections can omit them.
    for (const key of ['created_at', 'updated_at']) {
        if (!fields.some((field) => field.key === key)) lines.push(`    ${key}?: string | null;`);
    }
    return `interface ${rowTypeName(table)} {\n${lines.join('\n')}\n}`;
}

function staticType(value: unknown): string {
    if (typeof value === 'string') return 'string';
    if (typeof value === 'number') return 'number';
    if (typeof value === 'boolean') return 'boolean';
    if (value === null || value === undefined) return 'null';
    return 'BfJson';
}

/** The type of one input, and the table whose row type it needs (if any). */
function inputType(binding: unknown, dataModel: unknown): { type: string; table: Json | null } {
    if (!isObject(binding)) return { type: 'BfJson', table: null };
    if (binding.kind === 'static') return { type: staticType(binding.value), table: null };
    if (binding.kind === 'measures') return { type: measuresInputType(binding, dataModel), table: null };
    if (binding.kind !== 'records' && binding.kind !== 'record') return { type: 'BfJson', table: null };
    if (binding.pick || binding.path) return { type: 'BfJson', table: null };
    const table = tableById(dataModel, binding.tableId);
    const row = table ? rowTypeName(table) : 'BfJson';
    return { type: binding.kind === 'records' ? `${row}[] | null` : `${row} | null`, table };
}

export interface ReactBlockTypesInput {
    inputs?: unknown;
    events?: unknown;
    dataModel?: unknown;
}

/** The text of `beeflow-env.d.ts` for one react_block. */
export function reactBlockEnvTypes({ inputs, events, dataModel }: ReactBlockTypesInput): string {
    const tables = new Map<string, Json>();
    const props: string[] = [];
    for (const [name, binding] of Object.entries(isObject(inputs) ? inputs : {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const { type, table } = inputType(binding, dataModel);
        if (table) tables.set(rowTypeName(table), table);
        props.push(`    ${propKey(name)}: ${type};`);
    }
    const eventNames = Object.keys(isObject(events) ? events : {}).filter(isIdentifier).sort();
    props.push('    emit: (event: BlockEventName, value?: BfJson) => Promise<{ ok: boolean }>;');
    return [
        '// The props the frame hands this React block, from its inputs, its events and the app\'s data model.',
        'type BfJson = null | boolean | number | string | BfJson[] | { [key: string]: BfJson };',
        ...[...tables.values()].map(rowInterface),
        `type BlockEventName = ${eventNames.length ? eventNames.map((n) => JSON.stringify(n)).join(' | ') : 'never'};`,
        `interface BlockProps {\n${props.join('\n')}\n}`,
        '',
    ].join('\n');
}

// ── Code components ─────────────────────────────────────────────────

/** The two modules of Bee Flow a code component may import; the frame runtime provides them. */
export const FRAME_MODULE_TYPES = `declare module '@beeflow/app' {
    export type Json = BfJson;
    export type Row = { [field: string]: BfJson };
    /** Why a call failed: too_large, rate, busy, unknown (not declared or not wired), bad_call, denied, unknown_measure, timeout, failed. */
    export interface CallError { code: string }
    /** The app look: the --bf-* variables, by name without the dashes ("primary", "surface", ...). */
    export interface Theme { [variable: string]: string }
    export function useTheme(): Theme;
    export function useRoute(): Readonly<Record<string, string | number | undefined>>;
    export function useStudio(component: never): never;
    /**
     * Runs the action this instance wires to the event. ok is false when it failed, was refused or
     * is not wired. result is the action's result, only for an event declared with returns: true.
     */
    export function emit(event: string, value?: Json): Promise<{ ok: boolean; result?: Json }>;
    /**
     * Reads the rows of a query this instance sets up, under the viewer's own rights. params fill the
     * query's placeholders by name (a parameter declared as cursor pages: pass the cursor of the last
     * answer). A records query answers its cursor for the next page and the total; a measures query
     * its asOf. Rejects with a CallError.
     */
    export function query(name: string, params?: { [name: string]: string | number | boolean | null }): Promise<{ rows: Row[]; cursor?: string; total?: number; asOf?: string }>;
    /** A declared query, refreshed on parameter changes. Pass null to pause. Declare a cursor parameter to page. */
    export interface QueryState<T> {
        rows: T[];
        total?: number;
        asOf?: string;
        cursor?: string;
        hasMore: boolean;
        loading: boolean;
        loadingMore: boolean;
        error: CallError | null;
        refresh: () => Promise<void>;
        loadMore: () => Promise<void>;
    }
    export function useQuery<T extends object = Row>(name: string | null, params?: { [key: string]: string | number | boolean | null }, cursorParam?: string): QueryState<T>;
    /** The app variable this instance maps the name to, and a setter (only for a variable declared write: true). */
    export function useVariable(name: string): [Json, (next: Json) => void];
    /** Opens the screen this instance maps the target to, with plain parameters. */
    export function navigate(target: string, params?: { [name: string]: string | number }): void;
}
declare module '@beeflow/ui' {
    import type { ReactElement, ReactNode } from 'react';
    export interface Column<Row> { key: string; label: string; width?: number; render?: (row: Row) => ReactNode }
    /** A table that draws only the rows in view: thousands of rows stay fast. */
    export function VirtualTable<Row extends { id: string }>(props: { rows: readonly Row[]; columns: Array<Column<Row>>; rowHeight?: number; height?: number; onRowClick?: (row: Row) => void }): ReactElement;
    export function Button(props: { children?: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost'; disabled?: boolean }): ReactElement;
    export function TextField(props: { label?: string; value: string; onChange: (value: string) => void; placeholder?: string }): ReactElement;
    export function SelectField(props: { label?: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }): ReactElement;
    export function CheckboxField(props: { label?: string; checked: boolean; onChange: (checked: boolean) => void }): ReactElement;${OPERATION_TYPES}
}
`;

const SHAPE_TS: Readonly<Record<string, string>> = Object.freeze({ string: 'string', number: 'number', boolean: 'boolean', date: 'string', json: 'BfJson', 'string[]': 'string[]' });
const SCALAR_TS: Readonly<Record<string, string>> = Object.freeze({
    string: 'string', url: 'string', markdown: 'string', icon: 'string', int: 'number', number: 'number', boolean: 'boolean', stringList: 'string[]', variable: 'BfJson',
});

function literalUnion(values: unknown): string {
    const list = Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : [];
    return list.length ? list.map((v) => JSON.stringify(v)).join(' | ') : 'string';
}

/** The row type a binding prop's shape gives, and the declarations it needs. */
function shapeRow(component: string, prop: string, shape: unknown, dataModel: unknown, decls: Map<string, string>): string {
    if (!isObject(shape)) return 'BfJson';
    if (typeof shape.table === 'string') {
        const table = tableById(dataModel, shape.table);
        if (!table) return 'BfJson';
        decls.set(rowTypeName(table), rowInterface(table));
        return rowTypeName(table);
    }
    if (isObject(shape.fields)) {
        const name = `${component}_${prop}_Row`;
        const lines = ['    id: string;', ...Object.entries(shape.fields).filter(([k]) => k !== 'id').map(([k, t]) => `    ${propKey(k)}: ${SHAPE_TS[String(t)] || 'BfJson'} | null;`)];
        decls.set(name, `interface ${name} {\n${lines.join('\n')}\n}`);
        return name;
    }
    return 'BfJson';
}

function propType(component: string, name: string, decl: Json, dataModel: unknown, decls: Map<string, string>): string {
    if (decl.type === 'enum') return literalUnion(decl.values);
    if (decl.type !== 'binding') return SCALAR_TS[String(decl.type)] || 'BfJson';
    const kinds = Array.isArray(decl.bindingKinds) ? decl.bindingKinds : ['records'];
    if (!kinds.includes('records')) return 'BfJson';
    return `${shapeRow(component, name, decl.shape, dataModel, decls)}[] | null`;
}

function namesOf(v: unknown): string[] {
    return Object.keys(isObject(v) ? v : {}).filter(isIdentifier).sort();
}

function nameUnion(names: string[]): string {
    return names.length ? names.map((n) => JSON.stringify(n)).join(' | ') : 'never';
}

const PARAM_TS: Readonly<Record<string, string>> = Object.freeze({ string: 'string', number: 'number', boolean: 'boolean', date: 'string', cursor: 'string' });

/**
 * Per declared query: `<Name>_<query>_Params` (its placeholders) and `<Name>_<query>_Row` (one row
 * of its answer: the shape's row, or a measures answer's columns as BfJson), and `<Name>QueryName`.
 */
function queryTypes(name: string, decl: Json, dataModel: unknown, decls: Map<string, string>): string[] {
    const queries = isObject(decl.queries) ? decl.queries : {};
    const out: string[] = [];
    for (const q of namesOf(queries)) {
        const d = isObject(queries[q]) ? queries[q] as Json : {};
        const params = Object.entries(isObject(d.params) ? d.params : {}).filter(([p]) => isIdentifier(p)).sort(([a], [b]) => (a < b ? -1 : 1));
        const shape = isObject(d.shape) ? d.shape : {};
        const row = Array.isArray(shape.measures) ? '{ [column: string]: BfJson }' : shapeRow(name, `query_${q}`, shape, dataModel, decls);
        out.push(`interface ${name}_${q}_Params {\n${params.map(([p, t]) => `    ${p}?: ${PARAM_TS[String(t)] || 'BfJson'} | null;`).join('\n')}\n}`);
        out.push(`type ${name}_${q}_Row = ${row};`);
    }
    out.push(`type ${name}QueryName = ${nameUnion(namesOf(queries))};`);
    return out;
}

/** The declarations of one component: <Name>Props, <Name>EventName, <Name>QueryName, <Name>VarName, <Name>TargetName. */
function componentTypes(name: string, decl: Json, dataModel: unknown, decls: Map<string, string>): string {
    const props = isObject(decl.props) ? decl.props : {};
    const lines: string[] = [];
    for (const prop of Object.keys(props).sort()) {
        const d = props[prop];
        if (!isObject(d) || !isIdentifier(prop)) continue;
        const optional = d.type !== 'binding' && d.default === undefined && d.required !== true;
        lines.push(`    ${propKey(prop)}${optional ? '?' : ''}: ${propType(name, prop, d, dataModel, decls)};`);
    }
    lines.push(decl.visual === true ? `    emit: import('@beeflow/app').${name}Studio['emit'];`
        : `    emit: (event: ${name}EventName, value?: BfJson) => Promise<{ ok: boolean; result?: BfJson }>;`);
    return [
        `type ${name}EventName = ${nameUnion(namesOf(decl.events))};`,
        ...queryTypes(name, decl, dataModel, decls),
        `type ${name}VarName = ${nameUnion(namesOf(decl.vars))};`,
        `type ${name}TargetName = ${nameUnion(namesOf(decl.targets))};`,
        `interface ${name}Props {\n${lines.join('\n')}\n}`,
    ].join('\n');
}

export interface CodeComponentTypesInput {
    components?: unknown;
    dataModel?: unknown;
    definition?: unknown;
}

/**
 * The text of `beeflow-env.d.ts` for an app's code components: per component its props, event,
 * variable and target names, the row types of the tables and shapes its schema names (only those),
 * and the two modules of Bee Flow. A field with read rights per role is optional; the model is the
 * only source of a row type.
 */
export function codeComponentEnvTypes({ components, dataModel, definition }: CodeComponentTypesInput): string {
    const decls = new Map<string, string>();
    const parts: string[] = [];
    const wired = projectWiring(definition);
    for (const name of Object.keys(isObject(components) ? components : {}).sort()) {
        const decl = (components as Json)[name];
        if (!isObject(decl) || !isIdentifier(name)) continue;
        parts.push(componentTypes(name, decl, dataModel, decls));
        parts.push(studioTypes(name, decl, wired.get(name) ?? []));
    }
    return [
        '// The types of this app\'s code components, from their schemas and the app\'s data model.',
        'type BfJson = null | boolean | number | string | BfJson[] | { [key: string]: BfJson };',
        ...decls.values(),
        ...parts,
        FRAME_MODULE_TYPES,
    ].join('\n');
}
