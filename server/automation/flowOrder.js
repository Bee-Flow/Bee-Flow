// @typecheck strict
'use strict';

/** @typedef {import('./validate/helpers').GraphDoc} GraphDoc */

/** @param {GraphDoc | null | undefined} definition */
function nodeIndices(definition) {
    const steps = Array.isArray(definition?.steps) ? definition.steps.filter(Boolean) : [];
    const extra = Array.isArray(definition?.triggers) ? definition.triggers : [];
    const roots = [definition?.trigger, ...extra].filter(t => t && t.id);
    /** @type {Map<string, number>} */
    const index = new Map();
    [...roots, ...steps].forEach((n, i) => { if (n?.id != null && !index.has(n.id)) index.set(n.id, i); });
    return index;
}

/**
 * The top-level nodes of a graph in the order they RUN — a port of the
 * builder's flow/flowOrder.js, kept in step with it so "step 4" on the
 * table's used-by panel is the same 4 the canvas wears.
 *
 * Kahn over `edges`, seeded from the trigger(s). Deterministic (ties break on
 * edge order, then `steps[]` index), total (a cycle's leftovers are appended
 * in authoring order rather than dropped) and shallow (loop bodies and
 * parallel branches are not descended into — they are numbered by their
 * parent). The trigger sits at index 0 and therefore always leads.
 * @param {GraphDoc | null | undefined} definition
 */
function flowOrder(definition) {
    const index = nodeIndices(definition);
    if (index.size === 0) return [];

    const edges = (Array.isArray(definition?.edges) ? definition.edges : [])
        .filter(e => e && index.has(e.from) && index.has(e.to));

    /** @type {Map<string, string[]>} */
    const outgoing = new Map();
    const indegree = new Map([...index.keys()].map(id => [id, 0]));
    edges.forEach(e => {
        const list = outgoing.get(e.from) || [];
        list.push(e.to);
        outgoing.set(e.from, list);
        indegree.set(e.to, (indegree.get(e.to) || 0) + 1);
    });

    /** @type {(a: string, b: string) => number} */
    const byIndex = (a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0);
    const ready = [...index.keys()].filter(id => (indegree.get(id) || 0) === 0).sort(byIndex);

    const out = [];
    const seen = new Set();
    while (ready.length) {
        const id = ready.shift();
        if (id == null || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        for (const to of outgoing.get(id) || []) {
            const left = (indegree.get(to) || 0) - 1;
            indegree.set(to, left);
            if (left <= 0 && !seen.has(to)) {
                ready.push(to);
                ready.sort(byIndex);
            }
        }
    }
    for (const id of index.keys()) if (!seen.has(id)) out.push(id);
    return out;
}

module.exports = { flowOrder };
