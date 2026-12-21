import { createBroker, parseCall, type Broker, type BrokerPorts } from './capabilityBroker';

/**
 * The broker of a code component drawn on its own: by app_code_render and by a component test
 * (server appStudio/code/codeRender.mts, appStudio/appTests/kinds/component.mts), in the headless
 * renderer. It is the real broker (./capabilityBroker.ts: the same call schemas, names and limits),
 * with the instance wired to every name the component declares and ports that answer from the
 * test's mocks instead of the app:
 *
 *   mocks.queries[name]  the rows a query answers (a list, or { rows, asOf })
 *   mocks.events[name]   the result an emitted event's run answers (an event declared returns: true)
 *   mocks.vars[name]     the starting value of a declared variable (the frame state)
 *
 * Nothing is read and nothing runs: every call is recorded as { op, name, args } in `calls`, in
 * order, so a test can say what the component asked for. A name the component does not declare is
 * refused (`unknown`) exactly as on a live page.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o: unknown, k: string): unknown => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
const names = (decl: unknown, part: string): string[] => Object.keys(isObj(own(decl, part)) ? own(decl, part) as Obj : {});

export interface FakeMocks { queries?: Obj; events?: Obj; vars?: Obj }
export interface FakeCall { op: string; name: string; args?: unknown }

const MOCK = '__mock:';

/** The instance wiring that reaches every declared name, so the broker asks the fake ports. */
function fakeWiring(decl: unknown): Obj {
    const by = (part: string, value: (name: string) => unknown): Obj => Object.fromEntries(names(decl, part).map((n) => [n, value(n)]));
    return {
        events: by('events', (n) => `${MOCK}${n}`),
        queries: by('queries', (n) => ({ kind: 'records', tableId: `${MOCK}${n}` })),
        vars: by('vars', (n) => n),
        targets: by('targets', (n) => `${MOCK}${n}`),
    };
}

const nameOf = (ref: string): string => (ref.startsWith(MOCK) ? ref.slice(MOCK.length) : ref);

function fakePorts(mocks: FakeMocks, setVar: BrokerPorts['setVar']): BrokerPorts {
    return {
        runAction: async (actionId) => ({ ok: true, result: own(mocks.events, nameOf(actionId)) ?? null }),
        readRecords: async (read) => {
            const answer = own(mocks.queries, nameOf(read.tableId));
            const rows = Array.isArray(answer) ? answer : own(answer, 'rows');
            const list = Array.isArray(rows) ? rows.filter(isObj) : [];
            return { rows: list.slice(0, read.limit), cursor: null, total: list.length };
        },
        readMeasures: async () => ({ rows: [], asOf: null }),
        setVar,
        navigate: () => {},
    };
}

export interface FakeBroker extends Broker {
    calls: FakeCall[];
    /** Only this draw sees updates to the initial mock values. */
    state: { vars: Obj; strings: Obj };
}

/** The declared variables with the mocks' starting values (null where the mocks give none). */
export function fakeVars(decl: unknown, mocks?: FakeMocks | null): Obj {
    return Object.fromEntries(names(decl, 'vars').map((n) => [n, own(mocks?.vars, n) ?? null]));
}

interface DrawOptions {
    decl: unknown;
    mocks?: FakeMocks | null;
    calls?: FakeCall[];
    onVars?: (vars: Obj) => void;
}

export function createFakeBroker({ decl, mocks, calls = [], onVars }: DrawOptions): FakeBroker {
    const state = { vars: fakeVars(decl, mocks), strings: {} };
    // Only the real broker can authorize a write. Never call the live app from a check.
    const ports = fakePorts(mocks ?? {}, (name, value) => {
        state.vars = { ...state.vars, [name]: value };
        onVars?.(state.vars);
    });
    const broker = createBroker({ decl, props: fakeWiring(decl), ports });
    return {
        calls,
        state,
        async handle(data) {
            const call = parseCall(data);
            if (call) calls.push({ op: call.op, name: call.name, ...(call.args !== null ? { args: call.args } : {}) });
            return broker.handle(data);
        },
    };
}
