import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { ActionState, RunOpts, Vars } from './actionRunner/core';
import type { AppDesign } from './appDesign';
import type { DataEntry, DataState } from './DataContext';
import { dataCacheKey } from './resolveBinding';

/**
 * App Studio runtime — the context every rendered component reads.
 *
 * One renderer serves both the editor canvas and the end-user run view; this
 * context is how components know which world they are in:
 *
 *   mode             — 'edit' | 'run'. In edit mode components render inert
 *                      (buttons don't fire, forms don't submit) and hidden
 *                      nodes stay findable; in run mode everything is live.
 *   selectedNodeId   — node highlighted on the editor canvas (null in run)
 *   onSelectNode     — editor selection callback (id | null)
 *   recentlyAddedIds — Set of node ids to flash as "just added"
 *   actionState      — { [actionId]: { status, result, error } } (see
 *                      useActionRunner.ts — the editor passes a stub)
 *   dataState        — { [cacheKey]: { status, result, error } } for
 *                      record/records/dataset bindings (see DataContext.jsx)
 *   runAction        — (actionId, opts) → void|Promise; the editor stubs it
 *   setVar           — (name, value) → void; writes the shared `vars` map
 *                      (useActionRunner.setVar). Interactive components
 *                      (filter_bar) use it to publish state like vars.filters;
 *                      surfaces that don't wire it fall back to the no-op
 *                      default and the component degrades to local state.
 *   registerFormValue— optional editor hook observing form field values
 *   currentUser      — { id, name, email, … } | null, exposed to formulas
 *   scope            — the memoized shared expression-scope root (buildScope);
 *                      AppRenderer extends it per-row for repeater item scope
 *                      and publishes the extension through ScopeProvider, so
 *                      useRuntime().scope is ALWAYS the scope of the subtree
 *                      the component actually sits in (see ScopeProvider).
 *
 * useRuntime() never throws: components rendered outside a provider (tests,
 * Storybook-style previews) get an inert run-mode default.
 */

/**
 * The shared expression-scope root: the object every formula evaluates
 * against, identical in shape on the client, in the inspector and on the server.
 */
export type ExpressionScope = {
    actions: Record<string, unknown>;
    form: Record<string, unknown>;
    forms: Record<string, unknown>;
    screen: Record<string, unknown>;
    vars: Vars;
    item: unknown;
    index: unknown;
    value: unknown;
    /** call_action params inside a called action ({} otherwise). */
    params: Record<string, unknown>;
    /** Inside a step's onError handler: { message, step, code, attempts, stepIndex? } (null otherwise). */
    error: Record<string, unknown> | null;
    currentUser: unknown;
    records: Record<string, unknown>;
    datasets: Record<string, unknown>;
    connectors: Record<string, unknown>;
    now: string;
    today: string;
    /** What components keep on screen (./uiState.ts); only present when the caller passed it. */
    ui?: unknown;
};

/** What buildScope reads; every part is optional. */
export interface BuildScopeInput {
    actionState?: ActionState | null;
    dataState?: DataState | null;
    form?: Record<string, unknown> | null;
    forms?: Record<string, unknown> | null;
    screen?: Record<string, unknown> | null;
    vars?: Vars | null;
    currentUser?: unknown;
    item?: unknown;
    index?: unknown;
    value?: unknown;
    params?: Record<string, unknown> | null;
    error?: Record<string, unknown> | null;
    now?: unknown;
    today?: unknown;
    /** The `ui` root (./uiState.ts). Left out, the scope has no `ui` key at all: today's shape. */
    ui?: unknown;
}

/** Per node id, the UI state that node starts in. The node's component decides what it reads. */
export type InitialUi = Readonly<Record<string, unknown>>;

/** What every rendered component reads through useRuntime(). */
export interface RuntimeValue {
    mode: 'edit' | 'run';
    selectedNodeId: string | null;
    onSelectNode: (id: string | null) => void;
    recentlyAddedIds: Set<string>;
    actionState: ActionState;
    dataState: DataState;
    runAction: (actionId: string, opts?: RunOpts) => void | Promise<void>;
    setVar: (name: string, value: unknown) => void;
    registerFormValue: ((formName: string, values: Record<string, unknown>) => void) | null;
    currentUser: unknown;
    appDesign: AppDesign | null;
    /**
     * UI state a host wants in place on the first paint (for example which modal is open or
     * which tab is active), keyed by node id. null = none, which is every host today.
     */
    initialUi: InitialUi | null;
    /** definition.format (schema 3) as AppRenderer found it; absent or null = values written as before (appFormat.ts). */
    appFormat?: unknown;
    /** definition.allowedLinkHosts (set by a person): the only hosts a bound image may load from. */
    linkHosts?: readonly string[] | null;
    /** definition.code (schema 4): the pin on the code tree and its build; a code_component draws from it. */
    appCode?: unknown;
    /** One sealed renderer for a project's full screens, only on the active viewer's surface. */
    projectScreen?: boolean;
    previewRole?: string | null;
    /** definition.codeComponents (schema 4): the declared components; a code_component reads its defaults there. */
    appCodeComponents?: unknown;
    /** Action result projections for code events with returns enabled. */
    actionResults?: ReadonlyMap<string, unknown>;
    /** Opens a screen of the app (the live surface's navigation); absent where nothing navigates (editor, previews). */
    navigate?: ((screenId: string, params?: unknown) => void) | null;
    scope: Partial<ExpressionScope>;
    /** Editor-only members (selection, preview role, …) that the canvas adds. */
    [key: string]: unknown;
}

const noop = () => {};
const EMPTY_SET = new Set<string>();

/** First claim wins the short scope name; a strictly better rank takes it over. */
function claimShortName(claimed: Record<string, number>, name: string, rank: number) {
    if (Object.prototype.hasOwnProperty.call(claimed, name) && claimed[name] >= rank) return false;
    claimed[name] = rank;
    return true;
}

/** How strong a dataState entry's claim on its short scope name is (see buildScope). */
function shortNameRank(cacheKey: string, entry: DataEntry) {
    if (entry.connectorId != null) {
        return cacheKey === dataCacheKey({ kind: 'connector', connectorId: entry.connectorId }) ? 1 : 0;
    }
    // An aggregate is tagged with the same tableId as a real row list, but its
    // rows are counts/totals — never records. Left at the default rank it could
    // win `records.<tableId>` and hand a formula [{count: 3}] where the author
    // meant the rows. Rank 0 keeps it addressable by full cache key only.
    if (String(cacheKey).startsWith('aggregate:')) return 0;
    const kind = String(cacheKey).startsWith('record:') ? 'record' : 'records';
    return (kind === 'records' ? 2 : 0)
        + (cacheKey === dataCacheKey({ kind, tableId: entry.tableId }) ? 1 : 0);
}

/**
 * buildScope(input) → the shared expression-scope ROOT object, IDENTICAL in
 * shape everywhere a formula evaluates (client runtime, inspector live-eval,
 * server). Keep this list in lockstep with the engine's scope-adapter root:
 *   { actions, form, forms, screen, vars, item, index, value, params, error, currentUser,
 *     records, datasets, connectors, now, today }
 *
 *   actions   — the actionState map ({ [id]: { status, result, error } }); a
 *               formula reads `actions.<id>.result`.
 *   records   — { [tableId]: rows }  derived from dataState entries
 *   datasets  — { [datasetId]: value } derived from dataState entries
 *   connectors— { [connectorId]: rows } derived from dataState entries
 *   now/today — ISO timestamp / YYYY-MM-DD date string. Pass them in to stamp
 *               ONCE per render pass; omitted → stamped fresh here.
 *
 * One screen can read the SAME table (or connector) through several queries,
 * but a formula can only name the table — so every entry is additionally
 * exposed under its exact cache key (collision-free) and the short name is
 * awarded by rank instead of by whoever was written last: a plain `records`
 * list beats a `record` lookup, an unfiltered query beats a filtered one, and
 * ties go to the first entry seen.
 */
export function buildScope(input: BuildScopeInput = {}): ExpressionScope {
    const {
        actionState = {},
        dataState = {},
        form = {},
        forms = {},
        screen = {},
        vars = {},
        currentUser = null,
        item,
        index,
        value,
        params,
        error,
        now,
        today,
    } = input;

    const records: Record<string, unknown> = {};
    const datasets: Record<string, unknown> = {};
    const connectors: Record<string, unknown> = {};
    const claimed: Record<string, number> = {};
    for (const [cacheKey, entry] of Object.entries(dataState || {})) {
        if (!entry || typeof entry !== 'object') continue;
        if (entry.connectorId != null) {
            connectors[cacheKey] = entry.result;
            if (claimShortName(claimed, `connector:${entry.connectorId}`, shortNameRank(cacheKey, entry))) {
                connectors[entry.connectorId] = entry.result;
            }
        } else if (entry.datasetId != null) {
            datasets[entry.datasetId] = entry.result;
        } else if (entry.tableId != null) {
            records[cacheKey] = entry.result;
            if (claimShortName(claimed, `table:${entry.tableId}`, shortNameRank(cacheKey, entry))) {
                records[entry.tableId] = entry.result;
            }
        }
    }

    const stampNow = typeof now === 'string' ? now : new Date().toISOString();
    const stampToday = typeof today === 'string' ? today : stampNow.slice(0, 10);

    return {
        actions: actionState || {},
        form: form || {},
        forms: forms || {},
        screen: screen || {},
        vars: vars || {},
        item,
        index,
        value,
        params: params && typeof params === 'object' && !Array.isArray(params) ? params : {},
        error: error && typeof error === 'object' && !Array.isArray(error) ? error : null,
        currentUser: currentUser || null,
        records,
        datasets,
        connectors,
        now: stampNow,
        today: stampToday,
        ...(input.ui !== undefined ? { ui: input.ui } : {}),
    };
}

export const DEFAULT_RUNTIME: RuntimeValue = Object.freeze({
    mode: 'run',
    selectedNodeId: null,
    onSelectNode: noop,
    recentlyAddedIds: EMPTY_SET,
    actionState: {},
    dataState: {},
    runAction: noop,
    setVar: noop,
    registerFormValue: null,
    currentUser: null,
    // App Design v2, resolved once by AppRenderer: { ...definition.design,
    // primary } or null. Components read it for looks only — never for data.
    // null means "no design authored", which is identity rendering.
    appDesign: null,
    initialUi: null,
    scope: Object.freeze(buildScope({ now: '1970-01-01T00:00:00.000Z' })),
});

const RuntimeContext = createContext<RuntimeValue>(DEFAULT_RUNTIME);

/**
 * A scope OVERRIDE for one subtree — the repeater's per-row scope and a form
 * container's `form` overlay. It must travel through context, not props:
 * every component resolves its OWN bindings against useRuntime().scope at
 * whatever depth it sits, so a scope handed down as a prop would never reach
 * them and `item.*` would read undefined inside a repeated row.
 */
const ScopeContext = createContext<ExpressionScope | null>(null);

export function RuntimeProvider({ value, children }: { value: RuntimeValue; children?: ReactNode }) {
    return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function ScopeProvider({ scope, children }: { scope?: ExpressionScope | null; children?: ReactNode }) {
    return <ScopeContext.Provider value={scope || null}>{children}</ScopeContext.Provider>;
}

export function useRuntime() {
    const runtime = useContext(RuntimeContext) || DEFAULT_RUNTIME;
    const scope = useContext(ScopeContext);
    return useMemo(
        () => (scope && scope !== runtime.scope ? { ...runtime, scope } : runtime),
        [runtime, scope],
    );
}

/** A repeated row, as far as its identity goes. */
interface RowItem {
    id?: unknown;
    _id?: unknown;
    recordId?: unknown;
}

/**
 * The identity of one repeated row — its record id when it has one, else its
 * position. React keys must follow the RECORD, not the index: keying by index
 * makes a reordered list reuse the previous row's component state (a half-typed
 * input jumps rows). AppRenderer and AppRepeater key their rows identically.
 */
export function rowKey(item: RowItem | string | number | boolean | null | undefined, index: number) {
    if (item && typeof item === 'object') {
        const id = item.id ?? item._id ?? item.recordId;
        if (typeof id === 'string' || typeof id === 'number') return `id:${id}`;
    }
    return `#${index}`;
}

/** Convenience: the current shared expression-scope root. */
function useScope() {
    return useRuntime().scope || DEFAULT_RUNTIME.scope;
}

