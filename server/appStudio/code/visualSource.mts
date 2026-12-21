/**
 * Studio owns a permanent id on each editable JSX element. The authoring path
 * persists those ids with the TSX so a later move is not a positional edit.
 * At build time project-local ids are scoped to a file, and the catalogue of
 * selectable parts travels with the exact JS artifact it describes.
 */
import { createHash, randomUUID } from 'node:crypto';
import { parse } from '@babel/parser';
import { projectSymbols, declaredOwner, type Site } from './visualSites.mts';
import { refreshFamilies } from './visualHooks.mts';

type Obj = Record<string, unknown>;
type Part = { owner?: string; id: string; tag: string; label?: string; text?: string; parent?: string; repeated?: boolean; children?: boolean };
type Entry = { main?: string; sites?: Site[]; file: string; parts: Part[]; imports: string[] };
type Insert = { at: number; end: number; text: string };
type Diagnostic = { file: string; line: number; col: number; code: string; message: string; source: string };
type Walk = {
    sites: Site[]; symbols: ReturnType<typeof projectSymbols>;
    file: string; prefix: string; parts: Part[]; imports: string[]; ids: Set<string>;
    diagnostics: Diagnostic[]; inserts: Insert[]; persist: boolean; controls: Map<string, string>;
};
type Cursor = { owner?: string; parent?: string; row?: string; svg?: boolean };
const MARKER = 'data-bf-part';
const SKIP = new Set(['style', 'script', 'title', 'link', 'meta', 'source', 'track', 'br', 'wbr', 'col', 'option', 'optgroup']);
const NO_CHILDREN = new Set(['input', 'textarea', 'select', 'svg', 'img', 'video', 'audio', 'canvas', 'hr', 'button']);
const PART_LIMIT = 12_000;
const asObject = (value: unknown): Obj => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
const items = (value: unknown): Obj[] => Array.isArray(value) ? value.map(asObject) : [];
const short = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

function problem(ctx: Walk, node: Obj, code: string, message: string) {
    const start = asObject(asObject(node.loc).start);
    if (ctx.diagnostics.length < 20) ctx.diagnostics.push({
        file: ctx.file, line: Number(start.line || 1), col: Number(start.column || 0) + 1, code, message, source: 'design',
    });
}

function validName(id: unknown): id is string {
    return typeof id === 'string' && id.length > 0 && id.length <= 80 && !/[^a-zA-Z0-9_-]/u.test(id);
}

function attribute(open: Obj, key: string): Obj | undefined {
    return items(open.attributes).find(a => asObject(a.name).name === key);
}

function literal(node: unknown): string | undefined {
    const obj = asObject(node);
    const v = obj.type === 'JSXExpressionContainer' ? asObject(obj.expression).value : obj.value;
    return typeof v === 'string' ? v.trim().slice(0, 320) : undefined;
}

function jsxText(node: Obj): string | undefined {
    const text = items(node.children).map(literal).filter(Boolean).join(' ').trim();
    return text ? text.slice(0, 320) : undefined;
}

/** Missing ids from older files get a deterministic fallback until the next authoring write. */
function identity(ctx: Walk, open: Obj, tag: string): string {
    const marker = attribute(open, MARKER);
    const id = literal(marker?.value);
    if (marker && !validName(id)) problem(ctx, open, 'BF3101', 'Use a unique, fixed data-bf-part name with letters, numbers, - or _.');
    const key = id || (ctx.persist ? 'p_' + randomUUID().replaceAll('-', '').slice(0, 16) : tag + '_' + ctx.parts.length);
    if (ctx.ids.has(key)) problem(ctx, open, 'BF3102', 'Two parts have the same identifier. Keep the existing id and remove it from the copy.');
    ctx.ids.add(key);
    const compiled = ctx.prefix + key;
    if (!ctx.persist || !marker) {
        const at = attributePosition(open);
        const value = ctx.persist ? key : compiled;
        ctx.inserts.push({ at: Number(marker?.start ?? at), end: Number(marker?.end ?? at), text: ` ${MARKER}="${value}"` });
    }
    return compiled;
}

function labelOf(open: Obj) {
    for (const attr of ['aria-label', 'placeholder', 'alt', 'title', 'name']) {
        const label = literal(attribute(open, attr)?.value);
        if (label) return label;
    }
    return undefined;
}

const UI_PARTS = new Set(['Button', 'TextField', 'CheckboxField', 'SelectField', 'VirtualTable', 'EstimateSheet', 'WorkQueue', 'ResourcePlanner']);

/** Aliases and namespace imports use the same editor adapter as a named import. */
function uiImports(body: unknown[]) {
    const controls = new Map<string, string>();
    for (const raw of body) {
        const node = asObject(raw);
        if (node.type !== 'ImportDeclaration' || literal(node.source) !== '@beeflow/ui') continue;
        for (const spec of items(node.specifiers)) {
            const local = String(asObject(spec.local).name);
            const name = String(asObject(spec.imported).name);
            if (spec.type === 'ImportNamespaceSpecifier') controls.set(local, '*');
            if (UI_PARTS.has(name)) controls.set(local, name);
        }
    }
    return controls;
}

function controlName(name: Obj, ctx: Walk) {
    if (name.type === 'JSXMemberExpression') {
        const namespace = String(asObject(name.object).name);
        const key = String(asObject(name.property).name);
        return ctx.controls.get(namespace) === '*' && UI_PARTS.has(key) ? key : null;
    }
    return ctx.controls.get(String(name.name));
}

function attributePosition(open: Obj) {
    return Number(asObject(open.typeParameters ?? open.typeArguments ?? open.name).end);
}

function inject(open: Obj, ctx: Walk, text: string) {
    const at = attributePosition(open);
    ctx.inserts.push({ at, end: at, text });
}

/** A call site is persistent just like a leaf. A second use of the same
 * component must not silently change which part a previous edit describes. */
function recordSite(open: Obj, ctx: Walk, cursor: Cursor, tag: string) {
    const ref = ctx.symbols.refs.get(tag);
    if (!ref) return;
    const attr = 'data-bf-use';
    const mark = attribute(open, attr);
    const raw = literal(mark?.value);
    if (mark && !validName(raw)) problem(ctx, open, 'BF3105', 'Give this component placement a fixed name.');
    const key = raw || (ctx.persist ? 'u_' + randomUUID().replaceAll('-', '').slice(0, 16) : tag + '_' + ctx.sites.length);
    // Existing unstamped projects keep their previous identities until edited.
    if (!mark && !ctx.persist) return;
    const id = 'u' + short(ctx.file + '#' + key);
    if (ctx.ids.has(id)) problem(ctx, open, 'BF3106', 'This component placement id is already in use. Remove it from the copy.');
    ctx.ids.add(id);
    if (!mark) inject(open, ctx, ` ${attr}="${key}"`);
    else if (!ctx.persist) ctx.inserts.push({ at: Number(mark.start), end: Number(mark.end), text: ` ${attr}="${id}"` });
    ctx.sites.push({ ...ref, id, owner: cursor.owner, parent: cursor.parent, position: ctx.parts.length, repeated: cursor.row ? true : undefined });
}

function elementTag(open: Obj, ctx: Walk, cursor: Cursor) {
    const name = asObject(open.name);
    const control = controlName(name, ctx);
    const tag = control || name.name;
    if (cursor.row && !ctx.persist && !attribute(open, 'data-bf-row')) inject(open, ctx, ` data-bf-row={${cursor.row}}`);
    if (!control && typeof tag === 'string' && /^[A-Z]/u.test(tag)) recordSite(open, ctx, cursor, tag);
    if (typeof tag !== 'string' || (!control && (!/^[a-z]/u.test(tag) || SKIP.has(tag)))) return null;
    if (control && !ctx.persist) inject(open, ctx, ` data-bf-control="${control}"`);
    return { tag, control };
}

function visitElement(node: Obj, ctx: Walk, cursor: Cursor): Cursor {
    const open = asObject(node.openingElement);
    const target = !cursor.svg && elementTag(open, ctx, cursor);
    if (!target) return cursor;
    const { tag, control } = target;
    if (attribute(open, 'dangerouslySetInnerHTML')) problem(ctx, open, 'BF3103', 'Use editable JSX children instead of injecting HTML.');
    const id = identity(ctx, open, tag);
    const part: Part = { id, tag, owner: cursor.owner, parent: cursor.parent, text: jsxText(node), label: labelOf(open) };
    if (!NO_CHILDREN.has(tag) && !control) part.children = true;
    if (control && tag.endsWith('Field')) part.text = literal(attribute(open, 'label')?.value);
    if (cursor.row) part.repeated = true;
    ctx.parts.push(part);
    return { ...cursor, parent: id, svg: tag === 'svg' };
}

function rowCallback(node: Obj): Obj | null {
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return null;
    const callee = asObject(node.callee);
    const method = asObject(callee.property).name;
    const from = method === 'from' && asObject(callee.object).name === 'Array';
    if (callee.computed || (!from && method !== 'map' && method !== 'flatMap')) return null;
    const fn = items(node.arguments)[from ? 1 : 0];
    return fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression' ? fn : null;
}

// A destructured label need not include the id or other fields an action needs.
// Capture the original record only in the compiled callback. Keep the arguments,
// receiver and destructuring semantics of the original TypeScript function.
function visitRow(fn: Obj, ctx: Walk, cursor: Cursor) {
    const param = items(fn.params).find(p => p.name !== 'this');
    if (param?.type === 'Identifier' && typeof param.name === 'string') {
        return visit(fn, ctx, { ...cursor, row: param.name });
    }
    const start = Number(fn.start);
    const end = Number(fn.end);
    const row = '__bfRow_' + short(ctx.file + '#' + start);
    const args = row + ', ...' + row + '_args';
    const before = ctx.inserts.length;
    visit(fn, ctx, { ...cursor, row });
    if (ctx.persist || before === ctx.inserts.length) return;
    const arrow = fn.type === 'ArrowFunctionExpression';
    ctx.inserts.push(
        { at: start, end: start, text: arrow ? `(${args}) => (` : `function(${args}) { return (` },
        { at: end, end, text: arrow ? `)(${args})` : `).call(this, ${args}) }` },
    );
}

function enter(obj: Obj, ctx: Walk, cursor: Cursor) {
    const owner = declaredOwner(obj);
    if (owner) return { owner };
    if (obj.type === 'ExportDefaultDeclaration' && ctx.symbols.main === 'default') return { owner: 'default' };
    return obj.type === 'JSXElement' ? visitElement(obj, ctx, cursor) : cursor;
}

function visit(value: unknown, ctx: Walk, at: Cursor) {
    const obj = asObject(value);
    if (!obj.type || typeof obj.type !== 'string') return;
    const cursor = enter(obj, ctx, at);
    const callback = rowCallback(obj);
    const spec = literal(obj.source) || (asObject(obj.callee).type === 'Import' ? literal(items(obj.arguments)[0]) : null);
    if (spec) ctx.imports.push(spec);
    for (const child of Object.values(obj)) {
        if (Array.isArray(child)) {
            for (const item of child) {
                if (callback && item === callback) visitRow(callback, ctx, cursor);
                else visit(item, ctx, cursor);
            }
        } else if (child && typeof child === 'object') visit(child, ctx, cursor);
    }
}

function applyInserts(source: string, inserts: Insert[]): string {
    let pos = 0;
    const sections: string[] = [];
    for (const insert of inserts.sort((a, b) => a.at - b.at || a.end - b.end)) {
        sections.push(source.slice(pos, insert.at), insert.text);
        pos = insert.end;
    }
    sections.push(source.slice(pos));
    return sections.join('');
}

function inspect(file: string, source: string, persist: boolean) {
    const ctx: Walk = { file, sites: [], symbols: projectSymbols([]), prefix: 's' + short(file) + '_', parts: [], imports: [], ids: new Set(), diagnostics: [], inserts: [], persist, controls: new Map() };
    let families = '';
    try {
        const tree = parse(source, { sourceType: 'module', plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'], attachComment: false });
        ctx.controls = uiImports(tree.program.body);
        ctx.symbols = projectSymbols(tree.program.body);
        visit(tree.program, ctx, {});
        if (!persist && file.endsWith('.tsx')) families = refreshFamilies(tree.program.body, ctx.prefix);
    } catch {
        problem(ctx, {}, 'BF3100', 'The visual editor could not understand this JSX. Check the source syntax and component structure.');
    }
    return { entry: { file, parts: ctx.parts, imports: ctx.imports, main: ctx.symbols.main, sites: ctx.sites.length ? ctx.sites : undefined }, diagnostics: ctx.diagnostics, source: applyInserts(source, ctx.inserts) + families };
}

/** A type error should still reach the real TypeScript compiler with the original location. */
export function stampVisualSource(file: string, source: string): string {
    if (!file.endsWith('.tsx')) return source;
    const out = inspect(file, source, true);
    return out.diagnostics.length ? source : out.source;
}

function visualEntries(value: unknown) {
    const entries: Record<string, string> = {};
    for (const [name, raw] of Object.entries(asObject(value))) {
        const decl = asObject(raw);
        if (decl.visual === true && typeof decl.entry === 'string') entries[name] = decl.entry;
    }
    return entries;
}

export function prepareVisualFiles(files: Record<string, string>, components: unknown) {
    const entries = visualEntries(components);
    const diagnostics: Diagnostic[] = [];
    if (!Object.keys(entries).length) return { files, catalog: '', diagnostics, bundledCatalog: () => '' };
    if (Object.hasOwn(files, 'app/Root.tsx')) entries.__bfRoot = 'app/Root.tsx';
    const transformed = { ...files };
    const modules: Entry[] = [];
    let count = 0;
    for (const [file, text] of Object.entries(files)) {
        if ((!file.endsWith('.tsx') && !file.endsWith('.ts')) || file.startsWith('__lib/')) continue;
        const out = inspect(file, text, false);
        count += out.entry.parts.length + (out.entry.sites?.length || 0);
        if (count > PART_LIMIT) {
            diagnostics.push({ file, line: 1, col: 1, code: 'BF3104', message: 'Too many visual parts in this project. Reuse shared components.', source: 'design' });
            break;
        }
        modules.push(out.entry);
        transformed[file] = out.source;
        diagnostics.push(...out.diagnostics);
    }
    function archive(included: Entry[]) {
        const manifest = Buffer.from(JSON.stringify({ entries, modules: included })).toString('base64');
        return `\n/*__bf_parts_base64__:${manifest}*/`;
    }
    // Vite is authoritative for aliases, import.meta.glob and lazy modules. Use its
    // resolved graph so the inspector never shows unused files from the project.
    function bundledCatalog(transformed: string[], imports: Record<string, string[]>) {
        const built = new Set(transformed);
        return archive(modules.filter(m => built.has(m.file)).map(m => ({
            ...m, imports: (imports[m.file] || []).filter(file => built.has(file)).map(file => '/' + file),
        })));
    }
    return { files: transformed, get catalog() { return archive(modules); }, diagnostics, bundledCatalog };
}
