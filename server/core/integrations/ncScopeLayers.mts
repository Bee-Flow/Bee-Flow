// A missing document permits the defaults. A document we cannot understand
// must never silently widen a previously restricted account.
type Entry = { mode: string; selected?: string[] };
type Layer = Record<string, Entry>;
type Clean = (value: unknown) => Layer;

function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function storedLayer(doc: unknown, clean: Clean, known: ReadonlySet<string>): Layer {
    if (!record(doc) || !record(doc.integrations) || (doc.v !== undefined && doc.v !== 1)) {
        throw new Error('Unreadable Nextcloud access settings');
    }
    const layer = clean(doc.integrations);
    for (const id of Object.keys(doc.integrations)) {
        if (known.has(id) && !Object.hasOwn(layer, id)) throw new Error('Invalid Nextcloud access setting');
    }
    return layer;
}

function includesFolder(roots: ReadonlySet<string>, path: string): boolean {
    if (roots.has('/') || roots.has(path)) return true;
    for (let slash = path.indexOf('/', 1); slash > 0; slash = path.indexOf('/', slash + 1)) {
        if (roots.has(path.slice(0, slash))) return true;
    }
    return false;
}

// Files grants include descendants. In either order the common part of a
// parent and a subfolder is the subfolder. All other resources are exact ids.
export function intersectSelections(id: string, a: Set<string>, b: Set<string>): Set<string> {
    if (id !== 'nextcloud') return new Set([...a].filter(value => b.has(value)));
    const shared = new Set<string>();
    for (const path of a) if (includesFolder(b, path)) shared.add(path);
    for (const path of b) if (includesFolder(a, path)) shared.add(path);
    return shared;
}
