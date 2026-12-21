/**
 * The one door between a code component's sealed frame and the app: every `bf-call` the frame
 * posts (through the relay, marketing/reactBlock/sealedRelay.ts) comes here, and only what this
 * broker answers goes back. The frame runs code the builder wrote, so every call is hostile until
 * checked:
 *
 *   - a schema per op (CALL_SCHEMAS): the fields it may have, of the types it may have; any other
 *     shape is `bad_call`;
 *   - the name is looked up with own keys only, in the maps this instance declared AND wired
 *     (`__proto__`, `constructor` never match): anything else is `unknown`;
 *   - the limits of code/runtimeLimits.mts on the server, handed in with the app (`code.limits`):
 *     a call larger than maxInBytes or an answer larger than maxOutBytes is `too_large` (never a
 *     cut answer), more than callsPerSecond is `rate`, more than callsInFlight waiting is `busy`.
 *     0 = unlimited.
 *
 * What a call does, all through paths the app already has (the ports the host hands in):
 *   emit(event, value)        runs the action the instance wires to the event (runAction); the
 *                             answer is { ok } plus, for an event declared returns: true, that
 *                             run's own result (RunOpts.onSettled)
 *   query(name, params)       the instance's query with the placeholders { param } filled from
 *                             `params` (each of its declared type), read under the viewer's rights
 *                             (the data batch routes): records a page of at most queryPageRows
 *                             with a cursor, measures with asOf and no cursor; a refused measure
 *                             is the error `unknown_measure`
 *   setVar(name, value)       a variable the component declared with write: true
 *   navigate(name, params)    the screen the instance wires to the target
 */

import { acceptsShape, acceptsValue, jsonValueBytes } from '@shared/appDefinition/valueShape.mts';

type CallOp = 'emit' | 'query' | 'setVar' | 'navigate';
type CallError = 'bad_call' | 'unknown' | 'too_large' | 'rate' | 'busy' | 'failed' | 'unknown_measure' | 'denied';
export type Reply = { ok: true; value: unknown } | { ok: false; error: { code: CallError } };

export interface BrokerLimits { maxInBytes: number; maxOutBytes: number; callsPerSecond: number; callsInFlight: number; queryPageRows: number }
const DEFAULT_LIMITS: Readonly<BrokerLimits> = Object.freeze({ maxInBytes: 256 * 1024, maxOutBytes: 1024 * 1024, callsPerSecond: 20, callsInFlight: 8, queryPageRows: 1000 });

type Obj = Record<string, unknown>;
export type RecordsRead = { tableId: string; filter?: unknown; search?: unknown; sort?: unknown; limit: number; cursor?: string };
export type RecordsPage = { rows: Obj[]; cursor?: string | null; total?: number | null };
export type MeasuresAnswer = { rows: Obj[]; asOf?: string | null };

export interface BrokerPorts {
    /** Run an action; resolves whether it ran to the end and that run's own result. */
    runAction: (actionId: string, value: unknown) => Promise<{ ok: boolean; result?: unknown }>;
    readRecords: (read: RecordsRead) => Promise<RecordsPage>;
    /** Throws an error with `code: 'unknown_measure'` for a measure the viewer may not read. */
    readMeasures: (query: Obj) => Promise<MeasuresAnswer>;
    setVar: (name: string, value: unknown) => void;
    navigate: (screenId: string, params: Record<string, string | number>) => void;
    /** The filters of the screen this instance is on, as measure query context (reportClauses.ts); empty when there are none. */
    reportContext?: () => unknown[];
}

export interface BrokerInput {
    /** The component's declaration (definition.codeComponents[name]). */
    decl: unknown;
    /** The placed instance's props (events, queries, vars, targets). */
    props: unknown;
    limits?: Partial<BrokerLimits> | null;
    ports: BrokerPorts;
    now?: () => number;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
/** An own, plain-object member of `map`, or null. */
const own = (map: unknown, key: string): unknown => (isObj(map) && Object.hasOwn(map, key) ? map[key] : null);
const fail = (code: CallError): Reply => ({ ok: false, error: { code } });

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
type FieldCheck = (v: unknown) => boolean;
const isName: FieldCheck = (v) => typeof v === 'string' && NAME.test(v);
const anyJson: FieldCheck = () => true; // checked for the entire message in checkedCall
const optionalObj: FieldCheck = (v) => v === null || v === undefined || isObj(v);

/** The fields of a call per op: exactly these, each passing its check. */
const CALL_SCHEMAS: Readonly<Record<CallOp, Readonly<Record<string, FieldCheck>>>> = Object.freeze({
    emit: { name: isName, args: anyJson },
    query: { name: isName, args: optionalObj },
    setVar: { name: isName, args: anyJson },
    navigate: { name: isName, args: optionalObj },
});

export type Call = { id: number; op: CallOp; name: string; args: unknown };

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isOp = (v: unknown): v is CallOp => typeof v === 'string' && Object.hasOwn(CALL_SCHEMAS, v);

/** Every field of `data` is one of the call's own or the op's, and each of the op's passes its check. */
function matchesSchema(data: Obj, schema: Readonly<Record<string, FieldCheck>>): boolean {
    if (Object.keys(data).some((key) => key !== 'type' && key !== 'id' && key !== 'op' && !Object.hasOwn(schema, key))) return false;
    return Object.entries(schema).every(([key, check]) => check(data[key]));
}

/** Only query parameters and the optional args member may be omitted. */
function checkedCall(data: unknown): { call: Call; bytes: number } | null {
    if (!isObj(data) || data.type !== 'bf-call' || !isId(data.id) || !isOp(data.op)) return null;
    if (!matchesSchema(data, CALL_SCHEMAS[data.op])) return null;
    const bytes = jsonValueBytes(data, data.op === 'query' || data.args === undefined);
    if (bytes === null) return null;
    return { call: { id: data.id, op: data.op, name: data.name as string, args: data.args ?? null }, bytes };
}

/** A `bf-call` message as a call, or null when it does not match its op's schema. */
export function parseCall(data: unknown): Call | null {
    return checkedCall(data)?.call ?? null;
}

const PARAM_CHECKS: Readonly<Record<string, FieldCheck>> = Object.freeze({
    string: (v) => typeof v === 'string' && v.length <= 2000,
    number: (v) => typeof v === 'number' && Number.isFinite(v),
    boolean: (v) => typeof v === 'boolean',
    date: (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
    cursor: (v) => typeof v === 'string' && v.length <= 2000,
});

/**
 * The query params as declared: every given one declared and of its type; null otherwise. A param
 * given as null or undefined counts as not given (its placeholder reads null), as the generated
 * types allow (`p?: T | null`).
 */
function checkParams(declared: unknown, given: unknown): Obj | null {
    const params = isObj(given) ? given : {};
    const out: Obj = {};
    for (const key of Object.keys(params)) {
        if (params[key] === null || params[key] === undefined) continue;
        const type = own(declared, key);
        const check = typeof type === 'string' && Object.hasOwn(PARAM_CHECKS, type) ? PARAM_CHECKS[type] : null;
        if (!check || !check(params[key])) return null;
        out[key] = params[key];
    }
    return out;
}

/** The instance's query with every { param } placeholder replaced by its value (null when not given). */
function fill(value: unknown, params: Obj, depth = 0): unknown {
    if (depth > 8 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => fill(v, params, depth + 1));
    const obj = value as Obj;
    if (Object.keys(obj).length === 1 && typeof obj.param === 'string') return Object.hasOwn(params, obj.param) ? params[obj.param] : null;
    const out: Obj = {};
    for (const [k, v] of Object.entries(obj)) out[k] = fill(v, params, depth + 1);
    return out;
}

/** The value of the query's cursor parameter (the one declared `cursor`), when the code passed one. */
function cursorOf(declared: unknown, params: Obj): string | undefined {
    for (const [k, t] of Object.entries(isObj(declared) ? declared : {})) {
        if (t === 'cursor' && typeof params[k] === 'string' && params[k]) return String(params[k]);
    }
    return undefined;
}

/** What one broker answers for: the instance, its limits and the app's ports. */
interface Scope { decl: unknown; props: unknown; lim: BrokerLimits; ports: BrokerPorts }

async function emitCall({ decl, props, ports }: Scope, name: string, value: unknown): Promise<Reply> {
    const event = own(own(decl, 'events'), name);
    const actionId = own(own(props, 'events'), name);
    if (!isObj(event) || typeof actionId !== 'string' || !actionId) return fail('unknown');
    if (!acceptsShape(event.inputShape, value)) return fail('bad_call');
    const run = await ports.runAction(actionId, value);
    return { ok: true, value: event.returns === true && run.ok ? { ok: true, result: run.result ?? null } : { ok: run.ok } };
}

async function measuresCall({ props, ports }: Scope, filled: Obj): Promise<Reply> {
    const { kind: _kind, ...q } = filled;
    // Only an instance that asks for it follows the filters of the screen; the code itself can never set one.
    const context = own(props, 'followFilters') === true && ports.reportContext ? ports.reportContext() : [];
    const answer = await ports.readMeasures(context.length ? { ...q, context } : q);
    return { ok: true, value: { rows: answer.rows, ...(answer.asOf ? { asOf: answer.asOf } : {}) } };
}

async function recordsCall({ lim, ports }: Scope, filled: Obj, cursor: string | undefined): Promise<Reply> {
    if (typeof filled.tableId !== 'string') return fail('denied');
    const asked = typeof filled.limit === 'number' && filled.limit > 0 ? filled.limit : lim.queryPageRows || 1000;
    const limit = lim.queryPageRows > 0 ? Math.min(asked, lim.queryPageRows) : asked;
    const page = await ports.readRecords({ tableId: filled.tableId, filter: filled.filter, search: filled.search, sort: filled.sort, limit, ...(cursor ? { cursor } : {}) });
    return { ok: true, value: { rows: page.rows, ...(page.cursor ? { cursor: page.cursor } : {}), ...(typeof page.total === 'number' ? { total: page.total } : {}) } };
}

async function queryCall(scope: Scope, name: string, args: unknown): Promise<Reply> {
    const declared = own(own(scope.decl, 'queries'), name);
    const binding = own(own(scope.props, 'queries'), name);
    if (!isObj(declared) || !isObj(binding)) return fail('unknown');
    const params = checkParams(declared.params, own(args, 'params') ?? args);
    if (!params) return fail('bad_call');
    const filled = fill(binding, params) as Obj;
    if (binding.kind === 'measures') return measuresCall(scope, filled);
    if (binding.kind !== 'records') return fail('denied');
    return recordsCall(scope, filled, cursorOf(declared.params, params));
}

function setVarCall({ decl, props, ports }: Scope, name: string, value: unknown): Reply {
    const declared = own(own(decl, 'vars'), name);
    const target = own(own(props, 'vars'), name);
    if (!isObj(declared) || typeof target !== 'string' || !target) return fail('unknown');
    if (declared.write !== true) return fail('denied');
    if (declared.type && value !== null && !acceptsValue(declared.type, value)) return fail('bad_call');
    ports.setVar(target, value);
    return { ok: true, value: null };
}

const isParamValue = (v: unknown): v is string | number => (typeof v === 'string' && v.length <= 200) || (typeof v === 'number' && Number.isFinite(v));

function navigateCall({ decl, props, ports }: Scope, name: string, args: unknown): Reply {
    const screenId = own(own(props, 'targets'), name);
    const target = own(own(decl, 'targets'), name);
    if (!isObj(target) || typeof screenId !== 'string' || !screenId) return fail('unknown');
    if (target.params && !acceptsShape({ fields: target.params }, args ?? {})) return fail('bad_call');
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(isObj(args) ? args : {})) {
        if (!NAME.test(k) || !isParamValue(v)) return fail('bad_call');
        params[k] = v;
    }
    ports.navigate(screenId, params);
    return { ok: true, value: null };
}

const OPS: Readonly<Record<CallOp, (scope: Scope, name: string, args: unknown) => Reply | Promise<Reply>>> = Object.freeze({
    emit: emitCall, query: queryCall, setVar: setVarCall, navigate: navigateCall,
});

/** A thrown port error as a reply: a refused measure keeps its code, anything else is `failed`. */
const thrown = (e: unknown): Reply => fail((e as { code?: unknown } | null)?.code === 'unknown_measure' ? 'unknown_measure' : 'failed');

export interface Broker {
    /** Answer one message from the frame: a reply for its id, or null when it is no call at all (dropped). */
    handle: (data: unknown) => Promise<{ id: number; reply: Reply } | null>;
}

/** A sliding one-second window: true when one more call would pass `perSecond` (0 = unlimited). */
function rateGate(perSecond: number, now: () => number): () => boolean {
    const recent: number[] = [];
    return () => {
        if (perSecond <= 0) return false;
        const t = now();
        while (recent.length && t - recent[0] >= 1000) recent.shift();
        if (recent.length >= perSecond) return true;
        recent.push(t);
        return false;
    };
}

export function createBroker({ decl, props, limits, ports, now = Date.now }: BrokerInput): Broker {
    const lim: BrokerLimits = { ...DEFAULT_LIMITS, ...(limits ?? {}) };
    const scope: Scope = { decl, props, lim, ports };
    const overRate = rateGate(lim.callsPerSecond, now);
    let inFlight = 0;

    /** Why the call may not run now, or null. */
    const refusal = (bytes: number): CallError | null => {
        if (lim.maxInBytes > 0 && bytes > lim.maxInBytes) return 'too_large';
        if (overRate()) return 'rate';
        return lim.callsInFlight > 0 && inFlight >= lim.callsInFlight ? 'busy' : null;
    };

    const runCall = async (call: Call): Promise<Reply> => {
        inFlight += 1;
        try {
            const reply = await OPS[call.op](scope, call.name, call.args);
            if (!reply.ok) return reply;
            const bytes = jsonValueBytes(reply.value);
            if (bytes === null) return fail('failed');
            return lim.maxOutBytes > 0 && bytes > lim.maxOutBytes ? fail('too_large') : reply;
        } catch (e) {
            return thrown(e);
        } finally {
            inFlight -= 1;
        }
    };

    return {
        async handle(data) {
            if (!isObj(data) || data.type !== 'bf-call' || !isId(data.id)) return null;
            const checked = checkedCall(data);
            if (!checked) return { id: data.id, reply: fail('bad_call') };
            const refused = refusal(checked.bytes);
            return { id: data.id, reply: refused ? fail(refused) : await runCall(checked.call) };
        },
    };
}
