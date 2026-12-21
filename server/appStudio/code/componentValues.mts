/**
 * The values and mocks a component test or app_code_render hands a code component, against what the
 * component declares now (codeComponents.<Name>: props, queries, events, vars). Pure.
 *
 * A test gives literal values only: a binding prop takes its rows as a list of objects (the fake
 * broker of the frame has no data model to read), every other prop a value of its declared type.
 * Checked as the generated types check the code (envTypes.mts):
 *   - a scalar prop is never null (null is only "no rows yet" of a binding), and a required prop
 *     needs a value that is not null;
 *   - each row of a binding prop has every field of its declared shape (`fields`, or the fields of
 *     its `table` in the data model when one is given) with a value of that field's type, or null.
 * A prop, query, event or variable renamed, removed or retyped since the test was written is a
 * problem here, so a component test fails on it before anything is drawn, saying which.
 */

import { isObject } from './codeComponents.mts';
import { ownerOnlyTable } from '../layerReadRole.mts';
import { tableFieldType } from '../../shared/appDefinition/visualSources.mts';

// Currency and unit formatting in the browser can insert non-breaking spaces.
export const visibleWords = (text: string) => text.replaceAll('\u00a0', ' ').replaceAll('\u202f', ' ').toLowerCase();

type Obj = Record<string, unknown>;
type Msg = { key: string; values: Record<string, string> };
/** `msg`: the same sentence as a key with values, so a screen says it in the person's language. */
export type ValueProblem = { prop: string; problem: 'unknown' | 'required' | 'type' | 'enum' | 'shape'; message: string; msg: Msg };
/** `path`: where in the test (`mocks.events.approve`). */
export type MockProblem = { path: string; message: string; msg: Msg };

const TYPE_OF: Readonly<Record<string, (v: unknown) => boolean>> = Object.freeze({
    string: (v) => typeof v === 'string',
    url: (v) => typeof v === 'string',
    markdown: (v) => typeof v === 'string',
    icon: (v) => typeof v === 'string',
    variable: (v) => typeof v === 'string',
    int: (v) => typeof v === 'number' && Number.isInteger(v),
    number: (v) => typeof v === 'number' && Number.isFinite(v),
    boolean: (v) => typeof v === 'boolean',
    stringList: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
    binding: (v) => v === null || (Array.isArray(v) && v.every(isObject)),
});

const WORD_OF: Readonly<Record<string, string>> = Object.freeze({
    int: 'a whole number', number: 'a number', boolean: 'true or false', stringList: 'a list of texts',
    binding: 'a list of rows (objects)',
});

/** A field value of a shape type (codeComponents.mts SHAPE_FIELD_TYPES); null is always allowed. */
const FIELD_OF: Readonly<Record<string, (v: unknown) => boolean>> = Object.freeze({
    string: (v) => typeof v === 'string',
    number: (v) => typeof v === 'number' && Number.isFinite(v),
    boolean: (v) => typeof v === 'boolean',
    date: (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
    'string[]': (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
    json: () => true,
});

function tableOf(shape: Obj, model: unknown) {
    if (typeof shape.table !== 'string') return undefined;
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : [];
    return tables.find(t => t.id === shape.table || t.key === shape.table);
}

/** The fields of a binding prop's shape: declared `fields`, or the fields of its `table` in `model`. */
function shapeFields(d: Obj, model: unknown): Record<string, string> | null {
    const shape = isObject(d.shape) ? d.shape : {};
    if (isObject(shape.fields)) return Object.fromEntries(Object.entries(shape.fields).map(([k, v]) => [k, String(v)]));
    const table = tableOf(shape, model);
    if (!table) return null;
    const fields = (Array.isArray(table.fields) ? table.fields : []).filter(isObject).filter((f) => typeof f.key === 'string');
    return Object.fromEntries(fields.map((f) => [String(f.key), tableFieldType(f)]));
}

/**
 * The columns of the sample row editor. Expose field labels and types only. Raw tables
 * cannot be app code inputs and never contribute columns, even for an invalid draft.
 */
export function sampleColumns(prop: Obj, model: unknown) {
    if (prop.type !== 'binding' || !isObject(prop.shape)) return undefined;
    const table = tableOf(prop.shape, model);
    if (ownerOnlyTable(table)) return undefined;
    const fields = shapeFields(prop, model);
    if (!fields) return undefined;
    const labels = new Map<string, string>();
    for (const field of Array.isArray(table?.fields) ? table.fields : []) {
        if (isObject(field) && typeof field.key === 'string' && typeof field.name === 'string') labels.set(field.key, field.name);
    }
    return Object.entries(fields).map(([key, type]) => ({ key, type, name: labels.get(key) || key }));
}

/** The first row field that does not fit the shape, as a sentence; null when every row fits. */
function rowsProblem(prop: string, rows: Obj[], fields: Record<string, string>): string | null {
    for (const [i, row] of rows.entries()) {
        for (const [field, type] of Object.entries(fields)) {
            if (field === 'id') continue;
            if (!Object.hasOwn(row, field)) return `Row ${i + 1} of "${prop}" has no field "${field}", which the component reads.`;
            const fits = Object.hasOwn(FIELD_OF, type) ? FIELD_OF[type] : FIELD_OF.json;
            if (row[field] !== null && !fits(row[field])) return `Row ${i + 1} of "${prop}" has "${field}" as ${JSON.stringify(row[field]).slice(0, 40)}; the component reads ${type}.`;
        }
    }
    return null;
}

const typeProblem = (prop: string, type: string, value: unknown): ValueProblem => ({
    prop, problem: 'type', message: `The prop "${prop}" takes ${WORD_OF[type] ?? `a ${type}`} now, not ${JSON.stringify(value).slice(0, 80)}.`, msg: { key: 'studio_tests.component_prop_type', values: { prop } },
});

/** What is wrong with one given value of a declared prop, or null. */
function propProblem(prop: string, d: Obj, value: unknown, model: unknown): ValueProblem | null {
    const type = String(d.type);
    if (type === 'enum') {
        const allowed = Array.isArray(d.values) ? d.values : [];
        const list = allowed.map((v) => JSON.stringify(v)).join(', ');
        return allowed.includes(value) ? null : { prop, problem: 'enum', message: `The prop "${prop}" is one of ${list}, not ${JSON.stringify(value)}.`, msg: { key: 'studio_tests.component_prop_enum', values: { prop, values: list } } };
    }
    const fits = Object.hasOwn(TYPE_OF, type) ? TYPE_OF[type] : null;
    if (!fits) return null;
    if (!fits(value)) return typeProblem(prop, type, value);
    if (type !== 'binding' || value === null) return null;
    const fields = shapeFields(d, model);
    const wrong = fields ? rowsProblem(prop, value as Obj[], fields) : null;
    return wrong ? { prop, problem: 'shape', message: wrong, msg: { key: 'studio_tests.component_prop_shape', values: { prop } } } : null;
}

/** What is wrong with `values` for the component `decl`, one line per prop; empty when they fit. */
export function valueProblems(decl: Obj, values: unknown, model?: unknown): ValueProblem[] {
    const declared = isObject(decl.props) ? decl.props : {};
    const given = isObject(values) ? values : {};
    const out: ValueProblem[] = [];
    for (const [prop, value] of Object.entries(given)) {
        const d = declared[prop];
        const problem = isObject(d)
            ? propProblem(prop, d, value, model)
            : { prop, problem: 'unknown' as const, message: `The component has no prop "${prop}" (any more). Declared: ${Object.keys(declared).join(', ') || 'none'}.`, msg: { key: 'studio_tests.component_prop_gone', values: { prop, declared: Object.keys(declared).join(', ') || '-' } } };
        if (problem) out.push(problem);
    }
    return [...out, ...requiredProblems(declared, given, new Set(out.map((p) => p.prop)))];
}

/** The required props without a value (null is no value for a scalar), past those already named. */
function requiredProblems(declared: Obj, given: Obj, named: Set<string>): ValueProblem[] {
    const out: ValueProblem[] = [];
    for (const [prop, d] of Object.entries(declared)) {
        if (!isObject(d) || d.required !== true || d.default !== undefined || named.has(prop)) continue;
        const missing = given[prop] === undefined || (given[prop] === null && d.type !== 'binding');
        if (missing) out.push({ prop, problem: 'required', message: `The prop "${prop}" is required and the test gives it no value.`, msg: { key: 'studio_tests.component_prop_required', values: { prop } } });
    }
    return out;
}

const SINGULAR: Readonly<Record<string, string>> = Object.freeze({ queries: 'query', events: 'event', vars: 'variable' });

/** What is wrong with one part of the mocks (queries, events, vars). */
function partProblems(key: string, part: unknown, decl: Obj): MockProblem[] {
    if (!isObject(part)) return [{ path: `mocks.${key}`, message: `mocks.${key} is an object of name -> answer.`, msg: { key: 'studio_tests.component_mock_part', values: { part: key } } }];
    const declared = isObject(decl[key]) ? decl[key] as Obj : {};
    const out: MockProblem[] = Object.keys(part).filter((name) => !Object.hasOwn(declared, name)).map((name) => ({
        path: `mocks.${key}.${name}`, message: `The component declares no ${SINGULAR[key]} "${name}" (any more).`,
        msg: { key: `studio_tests.component_mock_unknown_${SINGULAR[key]}`, values: { name, declared: Object.keys(declared).join(', ') || '-' } },
    }));
    if (key !== 'queries') return out;
    for (const [name, answer] of Object.entries(part)) {
        const rows = isObject(answer) ? answer.rows : answer;
        if (!Array.isArray(rows) || !rows.every(isObject)) out.push({ path: `mocks.queries.${name}`, message: `mocks.queries.${name} is a list of rows, or { rows, asOf }.`, msg: { key: 'studio_tests.component_mock_rows', values: { name } } });
    }
    return out;
}

/**
 * The mocks of the fake broker, checked against what the component declares: an answer per query
 * (rows, or { rows, asOf }), a result per event, a starting value per variable. A name the
 * component does not declare is a problem (the answer would never be asked for).
 */
export function mockProblems(decl: Obj, mocks: unknown): MockProblem[] {
    if (mocks === undefined || mocks === null) return [];
    if (!isObject(mocks)) return [{ path: 'mocks', message: 'mocks is { queries?, events?, vars? }.', msg: { key: 'studio_tests.component_mock_part', values: { part: 'mocks' } } }];
    return Object.keys(mocks).flatMap((key) => (Object.hasOwn(SINGULAR, key)
        ? partProblems(key, mocks[key], decl)
        : [{ path: `mocks.${key}`, message: `mocks.${key} is not a part of the fake broker (queries, events, vars).`, msg: { key: 'studio_tests.component_mock_part', values: { part: key } } }]));
}
