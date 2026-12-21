/** The two inert trailers on one immutable app bundle. No source is evaluated here. */
import { visualId, type VisualPart } from './visualDesign.mts';

type Site = { id: string; owner?: string; name: string; from?: string; position: number; parent?: string; repeated?: boolean };
type Leaf = VisualPart & { owner?: string };
type VisualModule = { file: string; parts: Leaf[]; imports: string[]; main?: string; sites?: Site[] };
type Catalog = { entries: Record<string, string>; modules: VisualModule[] };
type Bundle = { js: string; css: string; catalog?: Catalog };

function readTrailer(text: string, key: 'styles' | 'parts') {
    const marker = `\n/*__bf_${key}_base64__:`;
    const at = text.lastIndexOf(marker);
    if (at === -1 || !text.endsWith('*/')) return null;
    const encoded = text.slice(at + marker.length, -2);
    if (encoded.includes('*') || encoded.includes('\n')) return null;
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return { text: new TextDecoder().decode(bytes), rest: text.slice(0, at) };
}

export function readVisualBundle(input: string): Bundle {
    const marks = readTrailer(input, 'parts');
    const code = marks?.rest ?? input;
    const styles = readTrailer(code, 'styles');
    const catalog: Catalog | undefined = marks ? JSON.parse(marks.text) : undefined;
    return { js: styles?.rest ?? code, css: styles?.text ?? '', catalog };
}

function resolvePath(file: string, name: string) {
    if (name.startsWith('/')) return name.slice(1);
    if (name.startsWith('@/')) return name.slice(2);
    if (!name.startsWith('.')) return null;
    const stack = file.split('/').slice(0, -1);
    for (const piece of name.split('/')) {
        if (piece === '..') stack.pop();
        else if (piece && piece !== '.') stack.push(piece);
    }
    return stack.join('/');
}

function sourceModule(byPath: Map<string, VisualModule>, path: string) {
    for (const suffix of ['', '.tsx', '/index.tsx', '.ts', '/index.ts']) {
        const source = byPath.get(path + suffix);
        if (source) return source;
    }
}

type Group = { nodes: Array<{ part: VisualPart } | { site: Site; target: string }> };
const ownerId = (file: string, owner?: string) => file + '#' + (owner || '');

function groupFor(groups: Map<string, Group>, file: string, owner?: string) {
    const key = ownerId(file, owner);
    let group = groups.get(key);
    if (!group) {
        group = { nodes: [] };
        groups.set(key, group);
    }
    return group;
}

/** Keep call sites interleaved with their siblings. No app JS runs while the
 * editor enumerates even a currently hidden branch or a lazy child. */
function collectSites(groups: Map<string, Group>, modules: Map<string, VisualModule>, mod: VisualModule) {
    const sites = mod.sites || [];
    let cursor = 0;
    for (let index = 0; index <= mod.parts.length; index++) {
        while (cursor < sites.length && sites[cursor].position <= index) {
            const site = sites[cursor++];
            const path = site.from && resolvePath(mod.file, site.from);
            const ref = path ? sourceModule(modules, path.replace(/\.jsx?$/u, '')) : mod;
            if (!ref) continue;
            const target = ownerId(ref.file, site.name === 'default' ? ref.main : site.name);
            groupFor(groups, mod.file, site.owner).nodes.push({ site, target });
        }
        if (index >= mod.parts.length) continue;
        const { owner, ...part } = mod.parts[index];
        if (visualId(part.id)) groupFor(groups, mod.file, owner).nodes.push({ part });
    }
}

interface Position { prefix: string; parent?: string; repeated?: boolean }

function scopedPart(part: VisualPart, at: Position): VisualPart {
    if (!at.prefix) return part;
    return {
        ...part, source: part.id, id: at.prefix + part.id,
        parent: part.parent ? at.prefix + part.parent : at.parent,
        repeated: at.repeated || part.repeated,
    };
}

function instances(modules: Map<string, VisualModule>) {
    const groups = new Map<string, Group>();
    for (const mod of modules.values()) collectSites(groups, modules, mod);
    const called = new Set<string>();
    for (const group of groups.values()) for (const child of group.nodes) if ('site' in child) called.add(child.target);
    const parts: VisualPart[] = [];
    const seen = new Set<string>();
    let visited = 0;
    const visit = (key: string, at: Position, path: Set<string>) => {
        if (path.has(key) || path.size > 12) return;
        seen.add(key);
        path.add(key);
        for (const node of groups.get(key)?.nodes || []) {
            // Pathological fan-out must not expand without a bound in server or browser.
            if (++visited > 24000 || parts.length > 12000) break;
            if ('part' in node) parts.push(scopedPart(node.part, at));
            else visit(node.target, {
                prefix: at.prefix + node.site.id + '_',
                parent: node.site.parent ? at.prefix + node.site.parent : at.parent,
                repeated: node.site.repeated || at.repeated,
            }, path);
        }
        path.delete(key);
    };
    for (const key of groups.keys()) if (!called.has(key)) visit(key, { prefix: '' }, new Set());
    // Cycles and late-bound components still have an editable definition.
    for (const key of groups.keys()) if (!seen.has(key)) visit(key, { prefix: '' }, new Set());
    return visited > 24000 || parts.length > 12000 ? [] : parts;
}

/** Reachable parts only. A shared module can be used by more than one entry. */
export function visualParts(catalog: Catalog | undefined, name: string, fullScreen = true): VisualPart[] {
    const start = catalog?.entries?.[name];
    if (!start || !catalog) return [];
    const byPath = new Map(catalog.modules.map(m => [m.file, m]));
    const more = [start];
    if (fullScreen && catalog.entries.__bfRoot) more.push(catalog.entries.__bfRoot);
    const included = new Map<string, VisualModule>();
    while (more.length) {
        const path = more.pop()!;
        const mod = sourceModule(byPath, path);
        if (!mod || included.has(mod.file)) continue;
        included.set(mod.file, mod);
        for (const spec of mod.imports) {
            const dep = resolvePath(mod.file, spec);
            if (dep) more.push(dep.replace(/\.jsx?$/u, ''));
        }
    }
    return instances(included);
}

/** Only names travel into the frame. The first root of a call also determines
 * the call's position among its ordinary siblings. */
export function scopeIndex(parts: VisualPart[]) {
    const index: Record<string, string> = {};
    for (const { id, source } of parts) {
        if (!source) continue;
        const prefix = id.slice(0, -source.length);
        index[prefix] ??= id;
        index[id] = id;
    }
    return Object.keys(index).length ? index : undefined;
}
