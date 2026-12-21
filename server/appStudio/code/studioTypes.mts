/** Generate overloads for the actual capabilities of each component. A reusable
 * component sees the contracts of its placements, never the action bodies. */
import { codeComponentNodes, isObject, isMemberName } from './codeComponents.mts';

type Obj = Record<string, unknown>;
type Wiring = { props: Obj; actions: Obj };
const record = (v: unknown): Obj => isObject(v) ? v : {};
const keys = (v: unknown) => Object.keys(record(v)).filter(k => isMemberName(k)).sort();
const q = (s: string) => JSON.stringify(s);
const SCALARS = new Map<string, string>([
    ['string', 'string'], ['date', 'string'], ['number', 'number'], ['boolean', 'boolean'], ['string[]', 'string[]'],
]);
const scalar = (type: unknown) => typeof type === 'string' ? SCALARS.get(type) ?? 'BfJson' : 'BfJson';

function shapeType(shape: unknown, nullable = false) {
    const { type, fields } = record(shape);
    if (!isObject(fields)) return scalar(type);
    const members = keys(fields).map(k => `${q(k)}: ${scalar(fields[k])}${nullable ? ' | null' : ''}`);
    return `{ ${members.join('; ')} }`;
}

function paramType(params: unknown, optional: boolean) {
    const names = keys(params);
    if (!names.length) return 'Record<string, never>';
    return '{ ' + names.map(k => `${q(k)}${optional ? '?' : ''}: ${scalar(record(params)[k])}`).join('; ') + ' }';
}

export function projectWiring(def: unknown) {
    const out = new Map<string, Wiring[]>();
    const actions = record(record(def).actions);
    for (const { props } of codeComponentNodes(def)) {
        const name = props.component;
        if (typeof name !== 'string') continue;
        const list = out.get(name) || [];
        list.push({ props, actions });
        out.set(name, list);
    }
    return out;
}

function wiredAction(wiring: Wiring, event: string) {
    const id = record(wiring.props.events)[event];
    return typeof id === 'string' && Object.hasOwn(wiring.actions, id) ? record(wiring.actions[id]) : {};
}

function eventSignature(name: string, event: Obj, placements: Wiring[]) {
    const actions = placements.map(w => wiredAction(w, name));
    const inputs = actions.map(a => a.inputShape).filter(isObject);
    const input = event.inputShape ? shapeType(event.inputShape) : [...new Set(inputs.map(s => shapeType(s)))].sort().join(' & ');
    const results = actions.map(a => a.resultShape).filter(isObject);
    const result = event.resultShape ? shapeType(event.resultShape, true)
        : [...new Set(results.map(s => shapeType(s, true)))].sort().join(' | ') || 'BfJson';
    const args = input ? 'value: ' + input : 'value?: BfJson';
    const returned = event.returns === true ? `; result: ${result} | null` : '';
    return `emit(event: ${q(name)}, ${args}): Promise<{ ok: true${returned} } | { ok: false }>;`;
}

function querySignatures(name: string, queries: Obj) {
    return keys(queries).flatMap(query => {
        const cursor = keys(record(queries[query]).params).filter(p => record(record(queries[query]).params)[p] === 'cursor');
        const prefix = `${name}_${query}_`;
        const params = keys(record(queries[query]).params).length ? prefix + 'Params' : 'Record<string, never>';
        return [
            `query(name: ${q(query)}, params?: ${params}): Promise<{ rows: ${prefix}Row[]; cursor?: string; total?: number; asOf?: string }>;`,
            `useQuery(name: ${q(query)} | null, params?: ${params}, cursorParam?: ${cursor.map(q).join(' | ') || 'never'}): QueryState<${prefix}Row>;`,
        ];
    });
}

function variableSignature(name: string, decl: Obj) {
    const value = scalar(decl.type);
    const setter = decl.write === true ? `(next: ${value} | null) => void` : 'never';
    return `useVariable(name: ${q(name)}): [${value} | null, ${setter}];`;
}

function navigationSignature(name: string, decl: Obj) {
    const args = decl.params ? `params${keys(decl.params).length ? '' : '?'}: ${paramType(decl.params, false)}`
        : 'params?: Record<string, string | number>';
    return `navigate(target: ${q(name)}, ${args}): void;`;
}

export function studioTypes(name: string, decl: Obj, wiring: Wiring[]) {
    const events = record(decl.events);
    const methods = [
        ...keys(events).map(n => eventSignature(n, record(events[n]), wiring)),
        ...querySignatures(name, record(decl.queries)),
        ...keys(decl.vars).map(n => variableSignature(n, record(record(decl.vars)[n]))),
        ...keys(decl.targets).map(n => navigationSignature(n, record(record(decl.targets)[n]))),
        `useRoute(): Readonly<${paramType(decl.routeParams, true)}>;`,
        'useTheme(): Theme;',
    ];
    if (!keys(events).length) methods.push('emit(event: never): Promise<never>;');
    return [
        "declare module '@beeflow/app' {",
        `    export interface ${name}Studio {`,
        ...methods.map(line => '        ' + line),
        '    }',
        `    export function useStudio(component: ${q(name)}): ${name}Studio;`,
        '}',
    ].join('\n');
}
