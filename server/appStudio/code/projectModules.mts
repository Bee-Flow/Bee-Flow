/** A bounded project map for the assistant. No source text, row data or file contents here. */
import type { CodeFile } from '../../stores/studioAppCode/codeStore.mts';
import { isObject } from './codeComponents.mts';
import { alongside } from './projectStructure.mts';
import type { ProjectEdit } from './visualProject.mts';

type Obj = Record<string, unknown>;
const PAGE = 60;
export const versionArg = (v: unknown): number | undefined => (Number.isInteger(v) && Number(v) >= 0 ? Number(v) : undefined);

export function extraFiles(raw: unknown, entry: string): ProjectEdit[] | null {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > 64) return null;
    const edits: ProjectEdit[] = [];
    for (const f of raw) {
        if (!isObject(f) || typeof f.path !== 'string' || typeof f.text !== 'string') return null;
        const version = f.version === undefined ? 0 : versionArg(f.version);
        if (version === undefined) return null;
        edits.push({ path: alongside(entry, f.path), text: f.text, version });
    }
    return edits;
}

const folderOf = (path: string) => path.substring(0, path.lastIndexOf('/') + 1);

function foldersUnder(files: CodeFile[], folder: string) {
    const groups = new Map<string, number>();
    for (const f of files) {
        const end = f.path.indexOf('/', folder.length);
        if (end < 0) continue;
        const sub = f.path.substring(0, end + 1);
        groups.set(sub, (groups.get(sub) ?? 0) + 1);
    }
    return Array.from(groups, ([path, count]) => ({ path, count })).slice(0, PAGE);
}

export function projectMap(current: CodeFile[], def: Obj, a: Obj) {
    const raw = typeof a.folder === 'string' ? a.folder.trim() : '';
    const folder = !raw || raw.endsWith('/') ? raw : raw + '/';
    const term = typeof a.search === 'string' ? a.search.trim().toLowerCase() : '';
    const matches = (path: string) => path.startsWith(folder) && path.toLowerCase().includes(term);
    const all = current.filter(f => matches(f.path)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const start = Number.isSafeInteger(a.offset) && Number(a.offset) >= 0 ? Number(a.offset) : 0;
    const files = all.slice(start, start + PAGE).map(f => ({ path: f.path, size: f.size, version: f.fileVersion, origin: f.origin }));
    const declarations = isObject(def.codeComponents) ? def.codeComponents : {};
    const components = Object.entries(declarations).flatMap(([name, d]) => {
        if (!isObject(d) || typeof d.entry !== 'string') return [];
        const onPage = files.some(f => f.path === d.entry);
        const inside = !!folder && folder.startsWith(folderOf(d.entry));
        if (inside || onPage || (!folder && !term && current.length <= PAGE)) return [{ name, entry: d.entry }];
        return [];
    }).slice(0, PAGE);
    const next = start + PAGE < all.length ? start + PAGE : undefined;
    return { files, components, folders: foldersUnder(all, folder), total: all.length, ...(next ? { nextOffset: next } : {}) };
}
