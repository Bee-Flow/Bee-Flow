/** Owner-only reads of the saved graph, independent of the run history and of the live version. */
import { createRequire } from 'node:module';
import { REDACTED, redactSecrets, sensitiveParameter } from '../shared/definitionRedaction.mts';
import { scrubSource } from './importers/windmill/scrub.mts';

const nodeRequire = createRequire(import.meta.url);
const { makeAccess, text } = nodeRequire('./mcpRunReadAccess');
const { makeToolCall } = nodeRequire('./mcpToolCall');
const { draftRevision } = nodeRequire('../shared/automation/draftRevision');
const { stripCapturedData } = nodeRequire('../core/automationModel/testDataKeys');
const { PIN_FIELDS, walkAllSteps } = nodeRequire('./portability');

type Obj = Record<string, unknown>;
type Access = { loadOwnedAutomation(id: string, userId: string): Promise<{ automation: Obj }> };
const PAGE_CHARS = 48_000;
const paging = {
    offset: { type: 'integer', minimum: 0, description: 'For a large result pass nextOffset with the same revision.' },
    revision: { type: 'string', description: 'Read only this saved revision. Required on subsequent pages.' },
};

export const tools = [
    {
        name: 'automations_get_definition',
        description: 'Read your saved automation definition including triggers, edges, layers, bindings and code. Captured data and credentials are masked or omitted. Large results return JSON chunks: concatenate chunk values in order using nextOffset and revision.',
        parameters: { type: 'object', properties: paging },
    },
    {
        name: 'builder_get_step',
        description: 'Read one saved step or trigger by id with its code, incoming and outgoing edges. Omit layerKey for the root graph. Same redaction and chunk protocol as automations_get_definition.',
        parameters: {
            type: 'object',
            properties: { stepId: { type: 'string' }, layerKey: { type: 'string' }, ...paging },
            required: ['stepId'],
        },
    },
];
export const names = new Set(tools.map(t => t.name));
export const guide = 'Read the saved graph with automations_get_definition or one node with builder_get_step before editing. Never save a redaction marker back into a step. For chunked results keep the same arguments, passing revision and nextOffset as offset until nextOffset is null.';

function isObject(v: unknown): v is Obj {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

// Also handle secret literals inside code or templates and key/value query entries.
// Do this before slicing: a secret may straddle a page boundary.
function scrubLiterals(value: unknown, hits: { n: number }): unknown {
    if (typeof value === 'string') {
        const { text, removed } = scrubSource(value);
        hits.n += removed;
        return text;
    }
    if (Array.isArray(value)) return value.map(item => scrubLiterals(item, hits));
    if (!isObject(value)) return value;
    const field = value.key ?? value.name;
    if (typeof field === 'string' && sensitiveParameter(field) && Object.hasOwn(value, 'value')) {
        value.value = REDACTED;
        hits.n++;
    }
    for (const key of Object.keys(value)) value[key] = scrubLiterals(value[key], hits);
    return value;
}

function readStep(definition: Obj, args: Obj): Obj {
    const stepId = text(args.stepId);
    if (!stepId) return { error: 'stepId is required.' };
    const layerKey = args.layerKey === undefined ? null : text(args.layerKey);
    const layers = definition.layers;
    const graph = layerKey === null ? definition
        : isObject(layers) && Object.hasOwn(layers, layerKey) ? layers[layerKey] : null;
    if (!isObject(graph)) return { error: 'Unknown layerKey.' };
    const matches: Obj[] = [];
    walkAllSteps(graph, (node: Obj, layer: string | null) => {
        if (layer === null && node.id === stepId) matches.push(node);
    });
    if (matches.length !== 1) return { error: 'Expected one step or trigger in the selected graph. Check stepId and layerKey.' };
    const edges = Array.isArray(graph.edges) ? graph.edges.filter(isObject) : [];
    return {
        step: matches[0], layerKey,
        incoming: edges.filter(edge => edge.to === stepId),
        outgoing: edges.filter(edge => edge.from === stepId),
    };
}

function page(payload: Obj, offset: number): Obj {
    const json = JSON.stringify(payload);
    if (offset >= json.length) return { error: 'Offset is outside the result.' };
    if (offset === 0 && json.length <= PAGE_CHARS) return payload;
    let end = Math.min(offset + PAGE_CHARS, json.length);
    // Keep a surrogate pair together when the client decodes each chunk separately.
    const last = json.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    return { chunk: json.slice(offset, end), offset, nextOffset: end < json.length ? end : null };
}

export function makeReads(access: Access) {
    async function read(userId: string, args: Obj, single: boolean) {
        const { automation } = await access.loadOwnedAutomation(text(args.automationId), userId);
        const revision = draftRevision(automation);
        const offset = args.offset ?? 0;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Invalid offset.' };
        if ((offset > 0 || args.revision !== undefined) && args.revision !== revision) {
            return { error: 'Pass the current revision. Read again from offset 0.', code: 'automation_changed' };
        }
        const definition = stripCapturedData(structuredClone(automation.definition ?? {}));
        walkAllSteps(definition, (node: Obj) => {
            for (const field of PIN_FIELDS) delete node[field];
            if (node.type === 'http_request' && isObject(node.auth)) delete node.auth.connectionId;
        });
        const payload = single ? readStep(definition, args) : { definition };
        const hits = { n: 0 };
        const safe = scrubLiterals(redactSecrets(payload, hits), hits) as Obj;
        return { automationId: automation.id, revision, redacted: hits.n, ...page(safe, offset) };
    }
    return makeToolCall({
        automations_get_definition: (userId: string, args: Obj) => read(userId, args, false),
        builder_get_step: (userId: string, args: Obj) => read(userId, args, true),
    });
}

export const call = makeReads(makeAccess());
