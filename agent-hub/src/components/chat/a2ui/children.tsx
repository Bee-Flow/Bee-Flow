/**
 * A container's children (adjacency list): one id (`child`), a fixed list of ids, or a template that repeats one
 * component for every item of a list in the data model, each with its own scope (relative paths) and index (@index).
 * The node renderer itself comes through context, so the containers do not import it.
 */
import { createContext, Fragment, useContext, type ReactNode } from 'react';
import { A2UI_LIMITS, getPointer, resolvePath } from '@shared/a2ui/index.mjs';
import { useA2uiEnv, type NodeAt } from './renderEnv';

export type RenderNode = (id: string, at: NodeAt) => ReactNode;

export const RenderNodeContext = createContext<RenderNode | null>(null);

export function Child({ id, at }: { id: unknown; at: NodeAt }) {
    const render = useContext(RenderNodeContext);
    return typeof id === 'string' && render ? render(id, at) : null;
}

interface Template {
    componentId: string;
    path: string;
}

function templateOf(value: unknown): Template | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { componentId, path } = value as Record<string, unknown>;
    return typeof componentId === 'string' && typeof path === 'string' ? { componentId, path } : null;
}

/** The children as [key, id, where] triples, in order. */
export function useChildEntries(value: unknown, at: NodeAt): Array<[string, string, NodeAt]> {
    const env = useA2uiEnv();
    if (Array.isArray(value)) {
        return value.filter((id): id is string => typeof id === 'string').map((id, i) => [`${i}:${id}`, id, at]);
    }
    const template = templateOf(value);
    if (!template) return [];
    const listPointer = resolvePath(template.path, at.scope);
    const items = getPointer(env.model, listPointer);
    if (!Array.isArray(items)) return [];
    return items.slice(0, A2UI_LIMITS.templateItems).map((_, i) => [
        `t${i}`,
        template.componentId,
        { scope: `${listPointer}/${i}`, index: i, trail: at.trail },
    ]);
}

export function ChildList({ value, at }: { value: unknown; at: NodeAt }) {
    const render = useContext(RenderNodeContext);
    const entries = useChildEntries(value, at);
    if (!render) return null;
    return <>{entries.map(([key, id, where]) => <Fragment key={key}>{render(id, where)}</Fragment>)}</>;
}
