// Only an explicit public status and short literal may cross the response
// boundary. Never interpolate a request, a binding, a header or run data.
const allowed = [200, 201, 202, 204, 400, 409, 422] as const;
type Status = typeof allowed[number];
export type Reply = { status: Status; body: { code?: string } };
type Config = { replyStatus?: unknown; replyCode?: unknown };

export function webhookReply(step: Config): Reply | null {
    const status = allowed.find(value => value === step.replyStatus);
    if (!status) return null;
    if (status === 204) return { status, body: {} };
    const code = step.replyCode;
    if (typeof code !== 'string' || !code.length || code.length > 64) return null;
    const valid = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-';
    if (Array.from(code).some(c => !valid.includes(c))) return null;
    return { status, body: { code } };
}

type Node = { id?: string; type?: string; kind?: string; disabled?: boolean };
type Graph = { trigger?: Node; triggers?: unknown[]; steps?: Node[]; edges?: { from?: string; to?: string }[] };

function replyEdges(edges: Graph['edges']) {
    const outgoing = new Map<string, string[]>();
    for (const edge of Array.isArray(edges) ? edges : []) {
        if (!edge?.from || !edge.to) continue;
        const next = outgoing.get(edge.from) ?? [];
        next.push(edge.to);
        outgoing.set(edge.from, next);
    }
    return outgoing;
}

// A second webhook in the same graph should still acknowledge immediately
// if only the first one's path has a reply. Stop at a prior response since
// only the first one reached can answer the HTTP request.
export function responseTargets(graph: Graph, root?: string | null): Set<string> {
    const targets = new Set<string>();
    const steps = Array.isArray(graph?.steps) ? graph.steps : [];
    const replies = new Set(steps.filter(s => s?.type === 'webhook_response' && !s.disabled).map(s => s.id));
    if (!replies.size) return targets;
    const extra = Array.isArray(graph.triggers) ? graph.triggers : [];
    const roots = [graph.trigger, ...extra.filter((value): value is Node => !!value && typeof value === 'object')];
    const pending = roots.filter(t => t?.kind === 'webhook' && (!root || t.id === root)).map(t => t?.id);
    const outgoing = replyEdges(graph.edges);
    const seen = new Set<string>();
    while (pending.length) {
        const id = pending.pop();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (replies.has(id)) targets.add(id);
        else pending.push(...(outgoing.get(id) || []));
    }
    return targets;
}
