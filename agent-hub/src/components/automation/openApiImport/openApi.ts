/**
 * Read a local OpenAPI document as data. Only the derived operation records
 * survive the preview. No examples, defaults, free text, headers, callbacks,
 * external references, security schemes or code pass to the block API.
 */
type Json = Record<string, unknown>;
type Place = 'path' | 'query' | 'body';
type ValueType = 'string' | 'number' | 'boolean' | 'object' | 'array';
interface Input { place: Place; key: string; name: string; type: ValueType; required: boolean }
export interface Operation {
    path: string;
    method: string;
    inputs: Input[];
    needsAuth: boolean;
    overridesServer: boolean;
}
export interface ApiPreview { base: string; operations: Operation[]; skipped: number }
export const MAX_SPEC_BYTES = 1_048_576;
export const MAX_SELECTED = 20;
const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head']);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor', '.', '..']);
const SENSITIVE = /api[-_]?key|access[-_]?key|authorization|cookie|secret|signature|token|password|credential|^auth$|^sig$|^key$/i;
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

function parameterName(name: string) {
    return name.length >= 1 && name.length <= 50 && (LETTERS + '_').includes(name[0])
        && Array.from(name).every(char => (LETTERS + DIGITS + '_-').includes(char));
}

function literalHost(authority: string) {
    const [host, port, ...extra] = authority.split(':');
    if (!host || extra.length) return false;
    if (port !== undefined && (!port || port.length > 5 || !Array.from(port).every(c => DIGITS.includes(c)))) return false;
    return host.split('.').every(part => part.length > 0 && part.length <= 63
        && !part.startsWith('-') && !part.endsWith('-') && Array.from(part).every(c => (LETTERS + DIGITS + '-').includes(c)));
}

function object(value: unknown): Json {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function validPart(part: string) {
    return /^[A-Za-z0-9_~.-]{1,60}$/.test(part) && !FORBIDDEN.has(part);
}

function safePath(path: string, templates: boolean): boolean {
    if (!path.startsWith('/') || path.startsWith('//') || path.length > 500) return false;
    const parts = path.slice(1).split('/');
    return parts.every((part, i) => validPart(part) || (part === '' && i === parts.length - 1)
        || (templates && part.startsWith('{') && part.endsWith('}') && parameterName(part.slice(1, -1))));
}

/** Match literal HTTPS URLs. Names and addresses still pass through the
 * server's outbound network guard on each run, including DNS and redirects. */
export function httpsBase(value: unknown): string {
    if (typeof value !== 'string' || value.length > 800 || value.slice(0, 8).toLowerCase() !== 'https://') return '';
    const slash = value.indexOf('/', 8);
    if (!literalHost(value.slice(8, slash === -1 ? value.length : slash))) return '';
    if (slash !== -1 && !safePath(value.slice(slash), false)) return '';
    try {
        const url = new URL(value);
        const host = url.hostname;
        if (!host.includes('.') || host.endsWith('.localhost') || /^\d+\./.test(host)) return '';
        return url.href.replace(/\/$/, '');
    } catch { return ''; }
}

function suggestedBase(doc: Json): string {
    if (doc.swagger === '2.0' && typeof doc.host === 'string') {
        if (Array.isArray(doc.schemes) && !doc.schemes.includes('https')) return '';
        return httpsBase('https://' + doc.host + (typeof doc.basePath === 'string' ? doc.basePath : ''));
    }
    return Array.isArray(doc.servers) ? httpsBase(object(doc.servers[0]).url) : '';
}

/** Only local named components. The depth bound also stops cycles. */
function resolve(doc: Json, value: unknown): Json {
    let node = object(value);
    for (let depth = 0; '$ref' in node; depth++) {
        const ref = node.$ref;
        if (depth >= 6 || typeof ref !== 'string' || !ref.startsWith('#/')) return {};
        const parts = ref.slice(2).split('/');
        if (parts.length > 4 || !parts.every(validPart)) return {};
        node = doc;
        for (const part of parts) node = Object.hasOwn(node, part) ? object(node[part]) : {};
    }
    return node;
}

function valueType(schema: Json): ValueType | null {
    if (schema.type === 'integer') return 'number';
    if (schema.type === 'string' || schema.type === 'number' || schema.type === 'boolean'
        || schema.type === 'array' || schema.type === 'object') return schema.type;
    return schema.properties ? 'object' : null;
}

function validKey(key: unknown): key is string {
    return typeof key === 'string' && parameterName(key) && !FORBIDDEN.has(key) && !SENSITIVE.test(key);
}

function inputOf(doc: Json, data: Json): Input | null {
    const place = data.in;
    if (place !== 'path' && place !== 'query' && place !== 'body') return null;
    const key = place === 'body' ? 'body' : data.name;
    if (!validKey(key)) return null;
    const schema = resolve(doc, data.schema ?? data);
    const type = valueType(schema);
    if (!type || schema.format === 'password' || schema.format === 'binary') return null;
    if (place === 'body' ? !['object', 'array'].includes(type) : ['object', 'array'].includes(type)) return null;
    const name = place === 'body' ? 'body' : place + '_' + key.replace(/-/g, '_');
    return { place, key, name, type, required: place === 'path' || data.required === true };
}

function bodyParam(doc: Json, value: unknown): Json {
    const body = resolve(doc, value);
    const json = object(object(body.content)['application/json']);
    return { in: 'body', schema: json.schema, required: body.required };
}

function collectInputs(doc: Json, item: Json, operation: Json): Input[] | null {
    const params = new Map<string, Input>();
    for (const list of [item.parameters ?? [], operation.parameters ?? []]) {
        if (!Array.isArray(list) || list.length > 64) return null;
        for (const param of list) {
            const input = inputOf(doc, resolve(doc, param));
            if (!input) return null;
            params.set(input.place + ':' + input.key, input);
        }
    }
    if (operation.requestBody) {
        const body = inputOf(doc, bodyParam(doc, operation.requestBody));
        if (!body) return null;
        params.set('body:body', body);
    }
    const inputs = [...params.values()];
    if (new Set(inputs.map(i => i.name)).size !== inputs.length) return null;
    return inputs;
}

function hasSecurity(value: unknown) {
    return Array.isArray(value) && value.length > 0;
}

function allowsBody(doc: Json, op: Json, method: string) {
    const consumes = op.consumes ?? doc.consumes;
    return method !== 'get' && method !== 'head' && (!Array.isArray(consumes) || consumes.includes('application/json'));
}

function describe(doc: Json, item: Json, path: string, method: string): Operation | null {
    const op = object(item[method]);
    if (!safePath(path, true) || !Object.keys(op).length || op.$ref || op.callbacks) return null;
    const inputs = collectInputs(doc, item, op);
    if (!inputs) return null;
    const pathNames = new Set(path.split('/').filter(p => p.startsWith('{')).map(p => p.slice(1, -1)));
    const declared = inputs.filter(i => i.place === 'path');
    if (declared.length !== pathNames.size || declared.some(i => !pathNames.has(i.key))) return null;
    if (inputs.some(i => i.place === 'body') && !allowsBody(doc, op, method)) return null;
    return {
        path, method: method.toUpperCase(), inputs,
        needsAuth: hasSecurity(op.security ?? doc.security),
        overridesServer: Boolean(item.servers || op.servers || op.schemes),
    };
}

function supportedVersion(doc: Json) {
    return doc.swagger === '2.0' || (typeof doc.openapi === 'string' && /^3\.[0-2]\.\d+$/.test(doc.openapi));
}

export function readSpec(source: string): ApiPreview | null {
    if (source.length > MAX_SPEC_BYTES) return null;
    let doc: Json;
    try { doc = object(JSON.parse(source)); } catch { return null; }
    if (!supportedVersion(doc)) return null;
    const preview: ApiPreview = { base: suggestedBase(doc), operations: [], skipped: 0 };
    for (const [path, entry] of Object.entries(object(doc.paths))) {
        const item = object(entry);
        if (item.$ref) { preview.skipped++; continue; }
        for (const method of Object.keys(item)) {
            if (method === 'options' || method === 'trace') { preview.skipped++; continue; }
            if (!METHODS.has(method)) continue;
            const operation = describe(doc, item, path, method);
            if (operation) preview.operations.push(operation);
            else preview.skipped++;
            if (preview.operations.length + preview.skipped > 1000) return null;
        }
    }
    return preview.operations.length || preview.skipped ? preview : null;
}

const ref = (input: Input) => '{{trigger.output.' + input.name + '}}';

/** A regular, privately owned block with a caller contract. Passing a whole
 * JSON object as the body avoids templating an arbitrary string into JSON. */
export function buildBlock(operation: Operation, address: string) {
    const base = httpsBase(address);
    if (!base) throw new Error('Invalid OpenAPI base URL');
    const { method, inputs, path } = operation;
    const params = inputs.map(({ name, type, required }) => ({ name, type, required }));
    let url = base + path;
    for (const input of inputs.filter(i => i.place === 'path')) url = url.replaceAll('{' + input.key + '}', ref(input));
    const items = inputs.filter(i => i.place === 'query').map(input => ({ key: input.key, value: ref(input) }));
    const body = inputs.find(i => i.place === 'body');
    const request = {
        id: 'request', type: 'http_request', method, url, blockPrivateTargets: true, encodeUrlValues: true,
        acceptedStatuses: '200-299',
        ...(items.length ? { query: { mode: 'fields', items } } : {}),
        ...(body ? { body: ref(body), headers: { 'Content-Type': 'application/json' } } : {}),
    };
    const fields = Object.fromEntries(['status', 'data', 'body'].map(name =>
        [name, { kind: 'ref', path: 'steps.request.output.' + name }]));
    return {
        title: method + ' ' + path,
        definition: {
            schemaVersion: 2,
            trigger: { id: 'trg', type: 'trigger', kind: 'layer_input', params },
            steps: [request, { id: 'out', type: 'layer_output', fields }],
            edges: [{ from: 'trg', to: 'request' }, { from: 'request', to: 'out' }],
        },
    };
}
