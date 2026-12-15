import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { QueueSummary } from './localFiles/types';
import type { ReportFilter } from './reportClauses';

/**
 * App Studio runtime — the readable component state behind the formula root `ui`
 * (server/appStudio/componentSpecs/steps/set_ui.js):
 *
 *   ui.tabs.<tabsId>.active   the id of the tab a tabs group shows
 *   ui.modals.<modalId>.open  whether a modal is open
 *   ui.selection.<gridId>     the rows selected in a data_grid (always a list)
 *   ui.filters.<screenId>     the filters of a screen that works as a report, by key (reportClauses.ts)
 *   ui.drill.<chartId>        the values a drilled chart passed, coarse to fine
 *
 * The components keep their own React state exactly as before; in run mode they
 * also PUBLISH it here and register a SETTER, which the set_ui step calls. One
 * store per app surface keeps simultaneous runs and role previews independent,
 * including deferred updates aimed at components on another screen.
 *
 * Nothing re-renders for it unless something reads it: the renderer and the
 * data scope subscribe (useUiScope) only when the definition uses report filters or mentions `ui.`
 * (definitionReadsUi), so an app that never reads it renders exactly as before.
 */

export type UiStateName = 'activeTab' | 'open' | 'selection';

export interface UiScope {
    /** Counts only. File names, bytes and detected text never go into the automatic UI scope. */
    files?: Readonly<Record<string, QueueSummary>>;
    tabs: Readonly<Record<string, { active: unknown }>>;
    modals: Readonly<Record<string, { open: boolean }>>;
    selection: Readonly<Record<string, readonly unknown[]>>;
    filters: Readonly<Record<string, Readonly<Record<string, ReportFilter>>>>;
    drill: Readonly<Record<string, readonly unknown[]>>;
}

/** The branches a component publishes its own state to (the others are the report's: setReportFilter, setDrill). */
type Branch = 'tabs' | 'modals' | 'selection';
type Setter = (value: unknown) => void;

const BRANCH: Readonly<Record<UiStateName, Branch>> = Object.freeze({ activeTab: 'tabs', open: 'modals', selection: 'selection' });

const EMPTY_SCOPE: UiScope = Object.freeze({ tabs: Object.freeze({}), modals: Object.freeze({}), selection: Object.freeze({}), filters: Object.freeze({}), drill: Object.freeze({}) });

const keyOf = (state: UiStateName, nodeId: string) => `${state}:${nodeId}`;

function entryFor(state: UiStateName, value: unknown): unknown {
    if (state === 'activeTab') return { active: value ?? null };
    if (state === 'open') return { open: value === true };
    return Array.isArray(value) ? value : [];
}

function sameEntry(state: UiStateName, a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (state === 'activeTab') return (a as { active: unknown }).active === (b as { active: unknown }).active;
    if (state === 'open') return (a as { open: boolean }).open === (b as { open: boolean }).open;
    // A selection: the same rows in the same order (a grid hands over a new list on every render).
    const x = a as unknown[];
    const y = b as unknown[];
    return x.length === y.length && x.every((row, i) => row === y[i]);
}

export class UiStore {
    private snapshot: UiScope = EMPTY_SCOPE;
    private readonly listeners = new Set<() => void>();
    private readonly setters = new Map<string, Set<Setter>>();
    private readonly pending = new Map<string, unknown>();
    private readonly owners = new Map<string, symbol>();
    private readonly chartScreens = new Map<string, string>();

    readonly sessionId: string;
    constructor(sessionId = '') { this.sessionId = sessionId; }

    /** Form events and cached reads have the same lifetime as this surface. */
    channel(name: string) { return this.sessionId && name ? this.sessionId + '/' + name : name; }

    private notify() {
        for (const fn of [...this.listeners]) fn();
    }

    /** Publish one component's state (run mode). `owner` is the instance, so its unmount clears only what it wrote. */
    publishUiState = (state: UiStateName, nodeId: string, value: unknown, owner: symbol): void => {
        if (!nodeId) return;
        const branch = BRANCH[state];
        const next = entryFor(state, value);
        this.owners.set(`${branch}:${nodeId}`, owner);
        const current = this.snapshot[branch] as Record<string, unknown>;
        if (Object.hasOwn(current, nodeId) && sameEntry(state, current[nodeId], next)) return;
        this.snapshot = { ...this.snapshot, [branch]: { ...current, [nodeId]: next } };
        this.notify();
    };

    /** The filter of a screen set under its own name (a filter bar control, a chart's clicked bar): the same filter again changes nothing. */
    setReportFilter = (screenId: string, filter: ReportFilter): void => {
        const name = filter['key'];
        if (!screenId || !name) return;
        const screen = this.snapshot.filters[screenId] ?? {};
        const was = screen[name];
        if (was && JSON.stringify(was) === JSON.stringify(filter)) return;
        this.snapshot = { ...this.snapshot, filters: { ...this.snapshot.filters, [screenId]: { ...screen, [name]: filter } } };
        this.notify();
    };

    /** Remove the filter of a screen set under `name`. */
    clearReportFilter = (screenId: string, name: string): void => {
        const screen = this.snapshot.filters[screenId];
        if (!screen || !Object.hasOwn(screen, name)) return;
        const { [name]: _gone, ...rest } = screen;
        this.snapshot = { ...this.snapshot, filters: { ...this.snapshot.filters, [screenId]: rest } };
        this.notify();
    };

    /** Replace all the filters of a screen (a drill-through hands the context to the screen it opens). */
    replaceReportFilters = (screenId: string, filters: Readonly<Record<string, ReportFilter>>): void => {
        if (!screenId) return;
        this.snapshot = { ...this.snapshot, filters: { ...this.snapshot.filters, [screenId]: filters } };
        this.notify();
    };

    /** Set the values a chart passed in its drill (an empty list is the top level). */
    setDrill = (nodeId: string, steps: readonly unknown[], screenId?: string): void => {
        if (!nodeId) return;
        if (steps.length && screenId) this.chartScreens.set(nodeId, screenId);
        else if (!steps.length) this.chartScreens.delete(nodeId);
        const was = this.snapshot.drill[nodeId] ?? [];
        if (was.length === steps.length && was.every((v, i) => v === steps[i])) return;
        const { [nodeId]: _gone, ...rest } = this.snapshot.drill;
        this.snapshot = { ...this.snapshot, drill: steps.length ? { ...rest, [nodeId]: [...steps] } : rest };
        this.notify();
    };

    hasDrill(screenId: string) { return [...this.chartScreens.values()].includes(screenId); }

    /** Clear the chart selections and drill paths of one report in a single update. */
    clearReport = (screenId: string): void => {
        if (!screenId) return;
        const drill = { ...this.snapshot.drill };
        for (const [id, screen] of this.chartScreens) {
            if (screen !== screenId) continue;
            delete drill[id];
            this.chartScreens.delete(id);
        }
        this.snapshot = { ...this.snapshot, drill, filters: { ...this.snapshot.filters, [screenId]: {} } };
        this.notify();
    };

    /** Forget what `owner` published for this node (its unmount). */
    clearUiState = (state: UiStateName, nodeId: string, owner: symbol): void => {
        const branch = BRANCH[state];
        const ownerKey = `${branch}:${nodeId}`;
        if (this.owners.get(ownerKey) !== owner) return;
        this.owners.delete(ownerKey);
        const current = this.snapshot[branch] as Record<string, unknown>;
        if (!Object.hasOwn(current, nodeId)) return;
        const { [nodeId]: _gone, ...rest } = current;
        this.snapshot = { ...this.snapshot, [branch]: rest };
        this.notify();
    };

    /** A mounted instance's setter for set_ui; a value set before it mounted is handed over at once. Returns the cleanup. */
    registerUiSetter = (state: UiStateName, nodeId: string, fn: Setter): () => void => {
        if (!nodeId) return () => {};
        const key = keyOf(state, nodeId);
        let set = this.setters.get(key);
        if (!set) { set = new Set(); this.setters.set(key, set); }
        set.add(fn);
        if (this.pending.has(key)) {
            const value = this.pending.get(key);
            this.pending.delete(key);
            fn(value);
        }
        return () => {
            set.delete(fn);
            if (set.size === 0) this.setters.delete(key);
        };
    };

    /**
     * set_ui for activeTab, selection and modal visibility. No instance mounted: the value waits for the next one to mount.
     */
    setUiState = (nodeId: string, state: UiStateName, value: unknown): void => {
        if (!nodeId) return;
        const key = keyOf(state, nodeId);
        const set = this.setters.get(key);
        if (!set || set.size === 0) {
            if (state === 'open' && !value) this.pending.delete(key);
            else this.pending.set(key, value);
            return;
        }
        this.pending.delete(key);
        // A repeater mounts one modal per item. Open only the first, close them all.
        for (const fn of [...set]) {
            fn(value);
            if (state === 'open' && value) break;
        }
    };

    publishFileSummary(name: string, value: QueueSummary) {
        this.snapshot = { ...this.snapshot, files: { ...this.snapshot.files, [name]: value } };
        this.notify();
    }

    /** The current `ui` scope (stable until something changes). */
    getUiSnapshot = (): UiScope => {
        return this.snapshot;
    };

    subscribeUi = (fn: () => void): () => void => {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    };

    /** Tests only: forget every published value, setter and pending value. */
    resetUiStateForTests = (): void => {
        this.snapshot = EMPTY_SCOPE;
        this.chartScreens.clear();
        this.setters.clear();
        this.pending.clear();
        this.owners.clear();
        this.notify();
    };
}

// Standalone rendering also works outside a Studio surface, e.g. in the headless renderer.
export const standaloneUi = new UiStore();
export const UiStoreContext = createContext(standaloneUi);
export const useUiStore = () => useContext(UiStoreContext);

/** Append to existing query keys so invalidation by app or table still works. */
export function useUiQueryScope() {
    const { sessionId } = useUiStore();
    return sessionId ? [sessionId] : [];
}
export const {
    publishUiState, registerUiSetter, clearReportFilter, setReportFilter, replaceReportFilters,
    setDrill, getUiSnapshot, setUiState, resetUiStateForTests,
} = standaloneUi;

const noSubscription = () => () => {};
const emptySnapshot = () => EMPTY_SCOPE;

/** The `ui` scope, re-rendering on change, when `enabled`; undefined (and no subscription) otherwise. */
export function useUiScope(enabled: boolean): UiScope | undefined {
    const ui = useUiStore();
    const value = useSyncExternalStore(
        enabled ? ui.subscribeUi : noSubscription,
        enabled ? ui.getUiSnapshot : emptySnapshot,
        enabled ? ui.getUiSnapshot : emptySnapshot,
    );
    return enabled ? value : undefined;
}

const isIdentChar = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$' || c === '.';

/** Does this text name the root `ui` (as `ui.`, not as the tail of another name such as `gui.` or `a.ui.`)? */
export function mentionsUiRoot(text: string): boolean {
    for (let i = text.indexOf('ui.'); i !== -1; i = text.indexOf('ui.', i + 1)) {
        if (i === 0 || !isIdentChar(text[i - 1])) return true;
    }
    return false;
}

const readsCache = new WeakMap<object, boolean>();

/**
 * Does anything in the definition read the `ui` root? A text scan of the whole
 * definition, cached per definition object. A false positive only costs a
 * subscription. Report components can also use this state implicitly.
 */
export function definitionReadsUi(definition: unknown): boolean {
    if (!definition || typeof definition !== 'object') return false;
    const cached = readsCache.get(definition);
    if (cached !== undefined) return cached;
    let reads = false;
    try {
        const text = JSON.stringify(definition);
        // Even a plain measures chart can filter the other visuals when a person clicks a bar.
        reads = mentionsUiRoot(text) || text.includes('"kind":"measures"') || text.includes('"target":"screen"')
            || text.includes('"drill":[{') || text.includes('"drillTarget":"') || text.includes('"interactions":[{');
    } catch { reads = false; }
    readsCache.set(definition, reads);
    return reads;
}

/**
 * A component's side of it: publishes `value` (which must keep its identity while
 * it is unchanged) and lets set_ui call `apply` (null: the component has its own
 * way in, like the modal's open bus). Off when `enabled` is false (the editor
 * canvas), so the component then behaves exactly as it did before.
 */
export function usePublishedUiState(state: UiStateName, nodeId: string | null | undefined, value: unknown, apply: Setter | null, enabled: boolean): void {
    const ui = useUiStore();
    const [owner] = useState(() => Symbol(state));
    const applyRef = useRef(apply);
    useLayoutEffect(() => { applyRef.current = apply; });
    const settable = apply !== null;
    useEffect(() => {
        if (enabled && nodeId) ui.publishUiState(state, nodeId, value, owner);
    }, [ui, enabled, nodeId, state, value, owner]);
    useEffect(() => {
        if (!enabled || !nodeId) return undefined;
        const unregister = settable ? ui.registerUiSetter(state, nodeId, (v) => applyRef.current?.(v)) : () => {};
        return () => {
            unregister();
            ui.clearUiState(state, nodeId, owner);
        };
    }, [ui, enabled, nodeId, state, owner, settable]);
}
