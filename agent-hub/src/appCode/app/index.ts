/**
 * `@beeflow/app` inside the sealed frame of a code component (src/appCode/runtime/entry.ts): the
 * component's way out and its view of the app. Its declarations are the server's
 * (server/appStudio/code/envTypes.mts FRAME_MODULE_TYPES); this is the implementation. Every
 * call goes through ./bridge.ts to the app page's broker (runtime/code/capabilityBroker.ts),
 * which checks it against what this instance declared and wired.
 *
 *   emit(event, value)        runs the action wired to the event; { ok, result? } (result only for
 *                             an event declared returns: true); never rejects
 *   query(name, params)       the rows of a query of this instance; rejects with { code }
 *   useQuery(name, params)    current page(s), changes to parameters, refresh and loadMore
 *   useVariable(name)         [value, set] of the app variable this instance maps the name to
 *   navigate(target, params)  opens the screen this instance maps the target to
 *   useTheme()                the app look, the frame's --bf-* variables by name without the prefix
 *
 * Texts of the app in the viewer's language are not offered: an app has no text table to read
 * them from yet. The state the page posts keeps a `strings` slot (bridge.ts) for when it does.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { Bridge } from './bridge';
import { useBoundQuery } from './useQuery';

type Emit = (event: string, value?: unknown) => Promise<{ ok: boolean; result?: unknown }>;
type Theme = Record<string, string>;
export type QueryAnswer = { rows: Array<Record<string, unknown>>; cursor?: string; total?: number; asOf?: string };

const PREFIX = '--bf-';

/** The --bf-* custom properties of the frame's root element, by name without the prefix. */
function readTheme(doc: Document): Theme {
    const out: Theme = {};
    const view = doc.defaultView;
    if (!view) return out;
    const style = view.getComputedStyle(doc.documentElement);
    for (let i = 0; i < style.length; i += 1) {
        const name = style.item(i);
        if (name.startsWith(PREFIX)) out[name.slice(PREFIX.length)] = style.getPropertyValue(name).trim();
    }
    return out;
}

function useTheme(): Theme {
    return useMemo(() => readTheme(document), []);
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every interaction in an app code frame goes through the same instance broker. */
export function makeAppModule(bridge: Bridge) {
    const brokerEmit: Emit = async (event, value) => {
        const answer = await bridge.call('emit', event, value);
        if (!answer.ok || !isObj(answer.value)) return { ok: false };
        return answer.value.ok === true ? { ok: true, ...(Object.hasOwn(answer.value, 'result') ? { result: answer.value.result } : {}) } : { ok: false };
    };
    const query = async (name: string, params?: Record<string, unknown>): Promise<QueryAnswer> => {
        const answer = await bridge.call('query', name, params ?? {});
        if (!answer.ok) throw Object.assign(new Error(`query ${name} failed: ${answer.error.code}`), { code: answer.error.code });
        return answer.value as QueryAnswer;
    };
    const useQuery = (name: string | null, params?: Record<string, string | number | boolean | null>, cursorParam?: string) =>
        useBoundQuery(query, name, params, cursorParam);
    const useVariable = (name: string): [unknown, (next: unknown) => void] => {
        const value = useSyncExternalStore(bridge.subscribe, () => bridge.state().vars[name] ?? null);
        return [value, (next) => { void bridge.call('setVar', name, next); }];
    };
    const navigate = (target: string, params?: Record<string, string | number>): void => { void bridge.call('navigate', target, params ?? {}); };
    const noRoute = Object.freeze({});
    const useRoute = () => useSyncExternalStore(bridge.subscribe, () => bridge.state().route ?? noRoute);
    // The string literal passed to useStudio selects an overload, never a new capability.
    // The authority is always the current placement's broker.
    const studio = Object.freeze({ emit: brokerEmit, query, useQuery, useVariable, navigate, useTheme, useRoute });
    return Object.freeze({ ...studio, useStudio: () => studio });
}
