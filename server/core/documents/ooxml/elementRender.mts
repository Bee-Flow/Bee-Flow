/**
 * Writing the patches of ./elementPatch.mts as splices: an element patched in place becomes one
 * splice replacing it (start tag changed in place, children in schema order), a new child of an
 * element nobody rebuilds becomes one insertion at its schema place.
 *
 *   patchSplices(source, patches, lookup)   the splices of the patches of one part
 */
import type { ChildChange, ElementPatch } from './elementPatch.mts';
import { nameKey, rankOf, splitName, type QName } from './xmlOrder.mts';
import {
    applySplices, escapeAttribute, escapeText, insertAt, prefixFor, removeAttribute, replaceSpan, setAttribute, sliceOf,
    type Splice, type XmlAttribute, type XmlElement,
} from './xmlSpans.mts';

type Lookup = (el: XmlElement) => ElementPatch | undefined;

interface Renderer {
    source: string;
    lookup: Lookup;
    /** Elements with a patch somewhere below them. */
    dirty: ReadonlySet<XmlElement>;
}

/** Where names resolve: the nearest parsed element, and the prefixes new elements above declared. */
interface Scope {
    ctx: XmlElement | null;
    declared: Map<string, string>;
}

interface Piece {
    /** Schema rank; null for text, comments and children the table does not name. */
    rank: number | null;
    text: string;
}

function isNamespaceDeclaration(a: XmlAttribute): boolean {
    return a.name === 'xmlns' || a.prefix === 'xmlns';
}

/** A namespace declaration a written element needs. */
interface Declaration { prefix: string; uri: string }

/** The written name of `q` in `scope`; a namespace not bound there is declared (pushed to `decls`). */
function qualify(scope: Scope, q: QName, decls: Declaration[], attribute: boolean): string {
    if (!q.uri) return q.local;
    const found = scope.declared.get(q.uri) ?? (scope.ctx ? prefixFor(scope.ctx, q.uri) : undefined);
    if (found !== undefined && !(attribute && found === '')) return found ? `${found}:${q.local}` : q.local;
    decls.push({ prefix: q.prefix, uri: q.uri });
    scope.declared.set(q.uri, q.prefix);
    return `${q.prefix}:${q.local}`;
}

function rankIn(patch: ElementPatch, q: { uri: string; local: string }): number | null {
    if (!patch.table) return null;
    const rank = rankOf(patch.table, q.uri, q.local);
    return rank >= 0 ? rank : null;
}

/** The children `patch` adds (all of them when it is written fresh), rendered, in schema order. */
function newChildren(r: Renderer, patch: ElementPatch, scope: Scope): Piece[] {
    const out: Piece[] = [];
    for (const change of patch.children.values()) {
        if (change.kind === 'remove') continue;
        const q = change.kind === 'patch' ? change.patch : change.name;
        if (patch.fresh === null && (change.kind === 'patch' ? change.patch.element : patch.existingChild(q))) continue;
        out.push({ rank: rankIn(patch, q), text: renderChange(r, change, scope) });
    }
    return out.sort((x, y) => (x.rank ?? Infinity) - (y.rank ?? Infinity));
}

function renderChange(r: Renderer, change: ChildChange, scope: Scope, node?: XmlElement): string {
    if (change.kind === 'remove') return '';
    if (change.kind === 'raw') return change.xml;
    const el = change.patch.element ?? node;
    return el ? renderExisting(r, el, change.patch) : renderNew(r, change.patch, scope);
}

function renderNew(r: Renderer, patch: ElementPatch, outer: Scope): string {
    const scope: Scope = { ctx: outer.ctx, declared: new Map(outer.declared) };
    const decls: Declaration[] = [];
    const name = qualify(scope, splitName(patch.name), decls, false);
    const attrs: string[] = [];
    for (const a of patch.attributes.values()) {
        if (a.value !== null) attrs.push(`${qualify(scope, a, decls, true)}="${escapeAttribute(a.value)}"`);
    }
    const inner = patch.text ? escapeText(patch.text.value) : newChildren(r, patch, scope).map((p) => p.text).join('');
    const head = [name, ...decls.map((d) => `xmlns:${d.prefix}="${escapeAttribute(d.uri)}"`), ...attrs].join(' ');
    return inner ? `<${head}>${inner}</${name}>` : `<${head}/>`;
}

function shifted(splices: Splice[], by: number): Splice[] {
    return splices.map((s) => ({ start: s.start - by, end: s.end - by, text: s.text }));
}

/** Splices (on the source) for the attribute changes of `patch` on `el`; attributes the element lacks go to `added`. */
function attributeSplices(r: Renderer, el: XmlElement, patch: ElementPatch, added: Array<[string, string]>, decls: Declaration[]): Splice[] {
    const fresh = patch.fresh !== null;
    const splices: Splice[] = [];
    const scope: Scope = { ctx: el, declared: new Map() };
    const changes = [...patch.attributes.values()];
    const changed = (a: XmlAttribute): boolean => changes.some((c) => c.uri === a.uri && c.local === a.local);
    // Written fresh: every attribute goes, except those the patch sets (their value is replaced in place below).
    if (fresh) for (const a of el.attributes) if (!isNamespaceDeclaration(a) && !changed(a)) splices.push(removeAttribute(el, a.name) as Splice);
    for (const change of changes) {
        const existing = el.attributes.find((a) => a.uri === change.uri && a.local === change.local);
        if (existing) splices.push(change.value === null ? removeAttribute(el, existing.name) as Splice : setAttribute(r.source, el, existing.name, change.value));
        else if (change.value !== null) added.push([qualify(scope, change, decls, true), change.value]);
    }
    return splices;
}

/** The start tag with the patch's attribute changes; other attributes keep their text and quotes. */
function startTag(r: Renderer, el: XmlElement, patch: ElementPatch | undefined): string {
    if (!patch || (!patch.attributes.size && patch.fresh === null)) return sliceOf(r.source, el.openTag);
    const added: Array<[string, string]> = [];
    const decls: Declaration[] = [];
    const splices = attributeSplices(r, el, patch, added, decls);
    for (const d of decls) splices.push(setAttribute(r.source, el, `xmlns:${d.prefix}`, d.uri));
    for (const [name, value] of added) splices.push(setAttribute(r.source, el, name, value));
    return applySplices(sliceOf(r.source, el.openTag), shifted(splices, el.openTag.start));
}

/** An existing child as written, or rebuilt when a patch is at or below it. */
function renderChild(r: Renderer, node: XmlElement): string {
    const patch = r.lookup(node);
    if (patch || r.dirty.has(node)) return renderExisting(r, node, patch);
    return sliceOf(r.source, node.span);
}

/** The content of an existing element: its children with the patch's changes, new ones in schema order. */
function mergedChildren(r: Renderer, el: XmlElement, patch: ElementPatch | undefined): string {
    const scope: Scope = { ctx: el, declared: new Map() };
    const pieces: Piece[] = [];
    const used = new Set<string>();
    for (const node of el.children) {
        if (node.kind !== 'element') {
            pieces.push({ rank: null, text: sliceOf(r.source, node.span) });
            continue;
        }
        const key = nameKey(node.uri, node.local);
        const change = patch && !used.has(key) ? patch.children.get(key) : undefined;
        if (change) used.add(key);
        const text = change ? renderChange(r, change, scope, node) : renderChild(r, node);
        pieces.push({ rank: patch ? rankIn(patch, node) : null, text });
    }
    for (const piece of patch ? newChildren(r, patch, scope) : []) {
        const at = piece.rank === null ? -1 : pieces.findIndex((p) => p.rank !== null && p.rank > (piece.rank as number));
        if (at < 0) pieces.push(piece);
        else pieces.splice(at, 0, piece);
    }
    return pieces.map((p) => p.text).join('');
}

function renderExisting(r: Renderer, el: XmlElement, patch: ElementPatch | undefined): string {
    const tag = startTag(r, el, patch);
    let inner: string;
    if (patch?.text) inner = escapeText(patch.text.value);
    else if (patch && patch.fresh !== null) inner = newChildren(r, patch, { ctx: el, declared: new Map() }).map((p) => p.text).join('');
    else inner = mergedChildren(r, el, patch);
    if (!el.selfClosing && !inner && patch && patch.fresh !== null) return `${tag.slice(0, -1)}/>`;
    if (!el.selfClosing) return tag + inner + sliceOf(r.source, el.closeTag ?? { start: el.span.end, end: el.span.end });
    if (!inner) return tag;
    return `${tag.slice(0, -2).trimEnd()}>${inner}</${el.name}>`;
}

/** The insertions of an 'insert' patch: its new children at their schema places, one splice per place. */
function insertions(r: Renderer, el: XmlElement, patch: ElementPatch): Splice[] {
    const pieces = newChildren(r, patch, { ctx: el, declared: new Map() });
    if (!pieces.length) return [];
    if (el.selfClosing) {
        return [replaceSpan({ start: el.openTag.end - 2, end: el.openTag.end }, `>${pieces.map((p) => p.text).join('')}</${el.name}>`)];
    }
    const at = new Map<number, string>();
    const children = el.children.filter((n): n is XmlElement => n.kind === 'element');
    for (const piece of pieces) {
        const next = piece.rank === null ? undefined : children.find((c) => (rankIn(patch, c) ?? -1) > (piece.rank as number));
        const offset = next ? next.span.start : el.inner.end;
        at.set(offset, (at.get(offset) ?? '') + piece.text);
    }
    return [...at].map(([offset, text]) => insertAt(offset, text));
}

function rebuiltAbove(el: XmlElement, lookup: Lookup): boolean {
    for (let a = el.parent; a; a = a.parent) if (lookup(a)?.mode === 'rebuild') return true;
    return false;
}

export function patchSplices(source: string, patches: readonly ElementPatch[], lookup: Lookup): Splice[] {
    const dirty = new Set<XmlElement>();
    for (const p of patches) for (let a = p.element?.parent ?? null; a; a = a.parent) dirty.add(a);
    const r: Renderer = { source, lookup, dirty };
    const out: Splice[] = [];
    for (const patch of patches) {
        const el = patch.element;
        if (!el || rebuiltAbove(el, lookup)) continue;
        if (patch.mode === 'insert') {
            out.push(...insertions(r, el, patch));
            continue;
        }
        const text = renderExisting(r, el, patch);
        if (text !== sliceOf(source, el.span)) out.push(replaceSpan(el.span, text));
    }
    return out;
}
