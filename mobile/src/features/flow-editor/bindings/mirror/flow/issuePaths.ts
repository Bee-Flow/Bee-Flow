/** The validator uses structural paths. Never look for an id in a field
 * name (e.g. "to" in "steps[total].inputs.to") or in another scope. */
type RecordWithPath = { path?: string };
type NodeRef = { id?: string };
type Graph = { trigger?: NodeRef | null; triggers?: NodeRef[]; steps?: NodeRef[] };
type Scope = { kind?: string; callStepId?: string; layerKey?: string | null; childIds?: string[]; triggerId?: string | null };
type Records<T> = { errors?: T[]; warnings?: T[] };

const INDEXED = /^(?:steps|triggers)\[([^\]]+)\](?:\.|$)/;
function primaryTrigger(path: string) {
    return path === 'trigger' || path.startsWith('trigger.');
}

function pathOwner(path: unknown, triggerId?: string | null) {
    if (typeof path !== 'string') return null;
    if (primaryTrigger(path)) return triggerId || null;
    return INDEXED.exec(path)?.[1] || null;
}

/** Older loop diagnostics also use body.<local-id>.<field>. Only
 * recognise the short spelling immediately inside that loop's scope. */
function localOwner(path: string, base: string, trigger?: string | null) {
    const tail = path.slice(base.length);
    const owner = pathOwner(tail, trigger);
    if (owner || !base.endsWith('.body.')) return owner;
    const [local] = tail.split('.', 1);
    return local && !local.includes('[') && !local.includes(']') ? local : null;
}

export function fieldTail(path: unknown, stepId?: string) {
    if (typeof path !== 'string') return '';
    if (stepId?.includes('/')) {
        const local = stepId.split('/').at(-1);
        // Use a structural segment, not a later field subscript such as
        // inputs[x] when the step itself is named x.
        for (const marker of [`steps[${stepId}]`, `steps[${local}]`, `triggers[${local}]`, `.body.${local}`]) {
            const i = path.lastIndexOf(marker);
            if (i >= 0) {
                const rest = path.slice(i + marker.length);
                if (!rest || rest.startsWith('.')) return rest.slice(1);
            }
        }
        const trigger = path.lastIndexOf('.trigger.');
        if (trigger >= 0) return path.slice(trigger + '.trigger.'.length);
    }
    const tail = path.replace(INDEXED, '');
    return primaryTrigger(tail) ? tail.slice('trigger.'.length) : tail;
}

export function issueOwner(path: unknown, def: Graph | null | undefined) {
    if (!def || typeof path !== 'string') return null;
    const id = pathOwner(path, def.trigger?.id);
    if (!id) return null;
    if (primaryTrigger(path)) return id;
    const nodes = path.startsWith('triggers[') ? def.triggers : def.steps;
    return nodes?.some(s => s?.id === id) || def.trigger?.id === id ? id : null;
}

export function issuesForStep<T extends RecordWithPath>(validation: Records<T> | null | undefined, id?: string | null, triggerId?: string) {
    const matches = (rec: T) => !!id && pathOwner(rec?.path, triggerId) === id;
    return {
        errors: (validation?.errors || []).filter(matches),
        warnings: (validation?.warnings || []).filter(matches),
    };
}

function scopePath(prefix: string, scopes: Map<string, Scope>): string {
    let path = '';
    const chain = prefix.split('/');
    for (const [index, part] of chain.entries()) {
        const parent = scopes.get(chain.slice(0, index + 1).join('/'));
        path = parent?.kind === 'loop'
            ? `${path}steps[${parent.callStepId || part}].body.`
            : `layers.${parent?.layerKey}.`;
    }
    return path;
}

/** Index by validation scope, independent of the number of fields. Repeated calls to a flowlet
 * share a definition and hence the same issues, with separate canvas ids. */
export function indexStepIssues<T extends RecordWithPath>(
    validation: Records<T> | null | undefined, def: Graph | null | undefined,
    sidecar?: Iterable<[string, Scope]> | null,
) {
    const result = new Map<string, { errors: T[]; warnings: T[] }>();
    if (!def || (!validation?.errors?.length && !validation?.warnings?.length)) return result;
    const primary = def.trigger?.id;
    const scopes = new Map(sidecar);
    const add = (prefix: string, ids: Array<string | undefined>, trigger?: string | null) => {
        const base = prefix ? scopePath(prefix, scopes) : '';
        const entries = new Map<string, { errors: T[]; warnings: T[] }>();
        for (const key of ['errors', 'warnings'] as const) {
            for (const record of validation[key] || []) {
                const path = record?.path;
                if (typeof path !== 'string' || !path.startsWith(base)) continue;
                const id = localOwner(path, base, trigger);
                if (!id) continue;
                const items = entries.get(id) || { errors: [], warnings: [] };
                items[key].push(record);
                entries.set(id, items);
            }
        }
        for (const id of ids) {
            if (!id) continue;
            const items = entries.get(prefix ? id.slice(prefix.length + 1) : id);
            if (items) result.set(id, items);
        }
    };
    add('', [primary, ...(def.triggers || []).map(s => s?.id), ...(def.steps || []).map(s => s?.id)], primary);
    for (const [prefix, scope] of scopes) {
        add(prefix, scope.childIds || [], scope.triggerId?.slice(prefix.length + 1));
    }
    return result;
}
