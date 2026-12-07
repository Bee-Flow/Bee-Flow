/**
 * What every node of a surface reads while it is drawn (./A2uiNode.tsx): the surface, its data model as the person
 * sees it, how an input writes into it, how a button reaches the chat, and where a node sits (its template scope).
 */
import { createContext, useContext } from 'react';
import { coerceBoolean, evaluateDynamic, resolvePath } from '@shared/a2ui/index.mjs';
import type { A2uiComponent, A2uiEvalContext, A2uiSurface } from '@shared/a2ui/index.mjs';

export interface A2uiEnv {
    surface: A2uiSurface;
    model: Record<string, unknown>;
    locale: string;
    /** Write a value at an absolute pointer of the local model. */
    setValue: (pointer: string, value: unknown) => void;
    /** A button with an `action.event` was pressed. */
    sendEvent: (component: A2uiComponent, at: NodeAt) => void;
    /** A button can send an event now: the chat can send, no turn is running, the view is not read-only. */
    canSend: boolean;
    /** An earlier version of the surface: nothing can be entered or pressed (./SurfaceVersions.tsx). */
    readOnly?: boolean;
}

/** Where a node is drawn: the scope of the template item it sits in, the item's index, the ids above it. */
export interface NodeAt {
    scope: string;
    index?: number;
    trail: readonly string[];
}

export const A2uiEnvContext = createContext<A2uiEnv | null>(null);

/** Inside a button or another line of text: Text renders inline, without blocks. */
export const InlineTextContext = createContext(false);

/** A Modal's trigger: a press opens the modal instead of running the trigger's own action. */
export const PressOverrideContext = createContext<(() => void) | null>(null);

export function useA2uiEnv(): A2uiEnv {
    const env = useContext(A2uiEnvContext);
    if (!env) throw new Error('A2UI node outside a surface');
    return env;
}

export function evalContext(env: A2uiEnv, at: NodeAt, extra?: Partial<A2uiEvalContext>): A2uiEvalContext {
    return { dataModel: env.model, scope: at.scope, index: at.index, locale: env.locale, ...extra };
}

/** A value as text (protocol "Type conversion": null is '', objects are JSON). */
function asText(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    try {
        return JSON.stringify(value);
    } catch {
        return '';
    }
}

/** A property's value, evaluated where the node sits. */
export function evalProp(env: A2uiEnv, at: NodeAt, value: unknown): unknown {
    return value === undefined ? undefined : evaluateDynamic(value, evalContext(env, at));
}

export function evalText(env: A2uiEnv, at: NodeAt, value: unknown): string {
    return asText(evalProp(env, at, value));
}

export function evalBool(env: A2uiEnv, at: NodeAt, value: unknown): boolean {
    return coerceBoolean(evalProp(env, at, value));
}

/** The absolute pointer an input writes to, when its value is a `{"@path"}` binding; else null (read-only). */
function boundPointer(value: unknown, at: NodeAt): string | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const path = (value as Record<string, unknown>)['@path'];
    return typeof path === 'string' ? resolvePath(path, at.scope) : null;
}

/** The pointer an input may write to: none in a read-only version, else its `{"@path"}` binding. */
export function writablePointer(env: A2uiEnv, value: unknown, at: NodeAt): string | null {
    return env.readOnly ? null : boundPointer(value, at);
}

/** A string property of a component (an enum like `variant`), else the fallback. */
export function propString(component: A2uiComponent, key: string, fallback: string): string {
    const v = component[key];
    return typeof v === 'string' ? v : fallback;
}
