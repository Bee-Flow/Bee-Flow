import type { FlowDefinition, FlowEdge } from '../applyAddNode.types';

/**
 * Would adding edge `from → to` create a cycle? Walks the existing
 * graph: if `from` is reachable from `to`, the new edge closes a loop.
 */
export function createsCycle(def: FlowDefinition, from: string, to: string) {
    const adj = new Map<string | undefined, (string | undefined)[]>();
    for (const e of (def.edges || []) as FlowEdge[]) {
        if (!adj.has(e.from)) adj.set(e.from, []);
        (adj.get(e.from) as (string | undefined)[]).push(e.to);
    }
    const stack: (string | undefined)[] = [to];
    const seen = new Set<string | undefined>();
    while (stack.length) {
        const cur = stack.pop();
        if (cur === from) return true;
        if (seen.has(cur)) continue;
        seen.add(cur);
        for (const next of (adj.get(cur) || [])) stack.push(next);
    }
    return false;
}
