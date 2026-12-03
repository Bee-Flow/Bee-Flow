/**
 * Elements of an XML part located by their source offsets, so an edit can change
 * one span of the original text and leave every other byte as it was.
 *
 * The tokenizer is saxes (well-formedness, namespaces); this module adds the
 * offsets. Every markup construct starts at the first "<" after the end of the
 * previous one, because character data cannot hold a raw "<"; a tag ends where
 * saxes reports it, a comment, CDATA section or processing instruction at its
 * closing delimiter. Attribute spans come from a scan of the start tag's own
 * text. Offsets are UTF-16 indexes into the part text (a JavaScript string),
 * [start, end).
 *
 *   parseXml(source, { partName })  the whole tree (XmlDocument); throws OfficeFileError
 *                                   'malformed_xml', or 'xml_doctype' for a DOCTYPE
 *   walkXml(source, visitor)        the same events without keeping children (large parts)
 *   childElements / firstChild / nthChild / descendants   navigation by local name and namespace
 *   getAttribute / getAttributeNS / attributeValue        an attribute with its spans
 *   textContent(node)               decoded text of the text and CDATA below a node
 *   prefixFor(el, uri)              the prefix bound to a namespace at an element
 *
 * Splices (replace, insert, delete a span; several at once) and escaping are in
 * ./xmlEdit.mts and ./xmlEscape.mts and re-exported here, so a format module
 * imports one file.
 */
import { createRequire } from 'node:module';
import { officeError, OfficeFileError } from './errors.mts';
import { decodeXmlText } from './xmlEscape.mts';
import { scanStartTag } from './xmlTag.mts';

export * from './xmlEdit.mts';
export * from './xmlEscape.mts';

const nodeRequire = createRequire(import.meta.url);

// The part of saxes this walker uses, as local shapes: the frontend typecheck follows server test
// imports without installing server dependencies, so this file names no package type.
interface SaxesAttributeNS { uri: string; value: string }
interface SaxesTagNS { name: string; prefix: string; local: string; uri: string; attributes: Record<string, SaxesAttributeNS>; isSelfClosing: boolean }
interface SaxParser {
    readonly position: number;
    on(event: 'doctype' | 'closetag', handler: () => void): void;
    on(event: 'error', handler: (err: Error) => void): void;
    on(event: 'xmldecl', handler: (decl: { version?: string; encoding?: string; standalone?: string }) => void): void;
    on(event: 'opentag', handler: (tag: SaxesTagNS) => void): void;
    on(event: 'comment' | 'cdata', handler: (text: string) => void): void;
    on(event: 'processinginstruction', handler: (pi: { target: string; body: string }) => void): void;
    write(chunk: string): { close(): unknown };
}
const { SaxesParser } = nodeRequire('saxes') as { SaxesParser: new (options: { xmlns: true; position: true }) => SaxParser };

export const XMLNS_URI = 'http://www.w3.org/2000/xmlns/';

/** [start, end) UTF-16 offsets into the part text. */
export interface Span {
    start: number;
    end: number;
}

export interface XmlAttribute {
    /** The qualified name as written ("r:id"). */
    name: string;
    prefix: string;
    local: string;
    /** The namespace URI ('' for an unprefixed attribute). */
    uri: string;
    /** The decoded, normalised value. */
    value: string;
    /** name="value", quotes included. */
    span: Span;
    /** The raw value between the quotes. */
    valueSpan: Span;
    quote: '"' | "'";
}

interface NodeBase {
    span: Span;
    parent: XmlElement | null;
}

export interface XmlElement extends NodeBase {
    kind: 'element';
    name: string;
    prefix: string;
    local: string;
    uri: string;
    /** In source order. */
    attributes: XmlAttribute[];
    /** "<name ...>" or "<name .../>". */
    openTag: Span;
    /** "</name>"; null for a self-closing element. */
    closeTag: Span | null;
    /** Between the tags; empty at openTag.end for a self-closing element. */
    inner: Span;
    selfClosing: boolean;
    /** Child nodes in order (empty in walkXml). */
    children: XmlNode[];
    /** 0 for the root element. */
    depth: number;
}

export interface XmlText extends NodeBase { kind: 'text'; /** Decoded. */ text: string }
export interface XmlCData extends NodeBase { kind: 'cdata'; text: string }
export interface XmlComment extends NodeBase { kind: 'comment'; text: string }
export interface XmlProcessingInstruction extends NodeBase { kind: 'pi'; target: string; body: string }
export type XmlNode = XmlElement | XmlText | XmlCData | XmlComment | XmlProcessingInstruction;

export interface XmlDeclaration { span: Span; version: string | undefined; encoding: string | undefined; standalone: string | undefined }

export interface XmlDocument {
    source: string;
    declaration: XmlDeclaration | null;
    root: XmlElement;
    /** Comments and processing instructions before the root element. */
    prolog: XmlNode[];
    /** Comments and processing instructions after it. */
    epilog: XmlNode[];
}

export interface XmlVisitor {
    /** An element's start tag was read: span.end, closeTag and inner are not known yet. */
    open?(el: XmlElement): void;
    /** An element ended: every span is final. */
    close?(el: XmlElement): void;
    /** A text, CDATA, comment or processing-instruction node (parent null outside the root). */
    node?(node: Exclude<XmlNode, XmlElement>): void;
}

export interface ParseOptions {
    /** Named in errors (detail only). */
    partName?: string;
}

type Prefixed = { prefix: string; local: string };

function splitName(name: string): Prefixed {
    const colon = name.indexOf(':');
    return colon < 0 ? { prefix: '', local: name } : { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
}

function makeAttributes(source: string, openTag: Span, saxAttributes: Record<string, SaxesAttributeNS>): XmlAttribute[] {
    return scanStartTag(source, openTag).map((raw) => {
        const sax = saxAttributes[raw.name];
        const { prefix, local } = splitName(raw.name);
        return {
            name: raw.name,
            prefix,
            local,
            uri: sax?.uri ?? '',
            value: sax?.value ?? decodeXmlText(source.slice(raw.valueSpan.start, raw.valueSpan.end)),
            span: raw.span,
            valueSpan: raw.valueSpan,
            quote: raw.quote,
        };
    });
}

class SpanWalker {
    lastEnd = 0;
    readonly stack: XmlElement[] = [];
    readonly top: Exclude<XmlNode, XmlElement>[] = [];
    root: XmlElement | null = null;
    declaration: XmlDeclaration | null = null;
    readonly source: string;
    readonly visitor: XmlVisitor;
    readonly keepChildren: boolean;

    constructor(source: string, visitor: XmlVisitor, keepChildren: boolean) {
        this.source = source;
        this.visitor = visitor;
        this.keepChildren = keepChildren;
    }

    get parent(): XmlElement | null {
        return this.stack[this.stack.length - 1] ?? null;
    }

    /** The start of the next markup construct; character data before it becomes a text node. */
    markup(): number {
        const start = this.source.indexOf('<', this.lastEnd);
        const parent = this.parent;
        if (parent && start > this.lastEnd) {
            const span = { start: this.lastEnd, end: start };
            this.emit({ kind: 'text', span, parent, text: decodeXmlText(this.source.slice(span.start, span.end)) });
        }
        return start;
    }

    emit(node: Exclude<XmlNode, XmlElement>): void {
        if (node.parent) {
            if (this.keepChildren) node.parent.children.push(node);
        } else if (node.kind !== 'text') {
            this.top.push(node);
        }
        this.visitor.node?.(node);
    }

    /** A construct ending with `delimiter`; returns its span. */
    delimited(open: number, delimiter: string): Span {
        const start = this.markup();
        const end = this.source.indexOf(delimiter, start + open) + delimiter.length;
        this.lastEnd = end;
        return { start, end };
    }

    openTag(tag: SaxesTagNS, end: number): void {
        const start = this.markup();
        const parent = this.parent;
        const openTag = { start, end };
        const el: XmlElement = {
            kind: 'element', name: tag.name, prefix: tag.prefix, local: tag.local, uri: tag.uri,
            attributes: makeAttributes(this.source, openTag, tag.attributes),
            span: { start, end: tag.isSelfClosing ? end : -1 }, openTag, closeTag: null,
            inner: { start: end, end: tag.isSelfClosing ? end : -1 }, selfClosing: Boolean(tag.isSelfClosing),
            children: [], parent, depth: this.stack.length,
        };
        if (parent && this.keepChildren) parent.children.push(el);
        if (!parent) this.root = el;
        this.stack.push(el);
        this.lastEnd = end;
        this.visitor.open?.(el);
    }

    closeTag(end: number): void {
        const open = this.stack[this.stack.length - 1] as XmlElement;
        // Text before the end tag belongs to the element it ends: read it while that element is on top.
        const start = open.selfClosing ? -1 : this.markup();
        const el = this.stack.pop() as XmlElement;
        if (!el.selfClosing) {
            el.closeTag = { start, end };
            el.inner = { start: el.openTag.end, end: start };
            el.span = { start: el.span.start, end };
            this.lastEnd = end;
        }
        this.visitor.close?.(el);
    }
}

function malformed(partName: string | undefined, reason: string): OfficeFileError {
    return officeError('malformed_xml', partName ? `${partName}: ${reason}` : reason);
}

function attach(parser: SaxParser, walker: SpanWalker, partName: string | undefined): void {
    parser.on('doctype', () => { throw officeError('xml_doctype', partName); });
    parser.on('error', (err: Error) => { throw malformed(partName, err.message); });
    parser.on('xmldecl', (decl) => {
        const span = walker.delimited(2, '?>');
        walker.declaration = { span, version: decl.version, encoding: decl.encoding, standalone: decl.standalone };
    });
    parser.on('opentag', (tag) => walker.openTag(tag, parser.position));
    parser.on('closetag', () => walker.closeTag(parser.position));
    parser.on('comment', (text) => {
        const span = walker.delimited(4, '-->');
        walker.emit({ kind: 'comment', span, parent: walker.parent, text });
    });
    parser.on('cdata', (text) => {
        const span = walker.delimited(9, ']]>');
        walker.emit({ kind: 'cdata', span, parent: walker.parent, text });
    });
    parser.on('processinginstruction', (pi) => {
        const span = walker.delimited(2, '?>');
        walker.emit({ kind: 'pi', span, parent: walker.parent, target: pi.target, body: pi.body });
    });
}

function run(source: string, visitor: XmlVisitor, keepChildren: boolean, options: ParseOptions): SpanWalker {
    const walker = new SpanWalker(source, visitor, keepChildren);
    const parser = new SaxesParser({ xmlns: true, position: true });
    attach(parser, walker, options.partName);
    try {
        parser.write(source).close();
    } catch (err) {
        if (err instanceof OfficeFileError) throw err;
        throw malformed(options.partName, err instanceof Error ? err.message : String(err));
    }
    if (!walker.root) throw malformed(options.partName, 'no root element');
    return walker;
}

/** The whole tree of an XML part, with spans. */
export function parseXml(source: string, options: ParseOptions = {}): XmlDocument {
    const walker = run(source, {}, true, options);
    const root = walker.root as XmlElement;
    const before = walker.top.filter((n) => n.span.start < root.span.start);
    const after = walker.top.filter((n) => n.span.start >= root.span.end);
    return { source, declaration: walker.declaration, root, prolog: before, epilog: after };
}

/** The parse events with spans, children not kept: for parts too large for a tree. */
export function walkXml(source: string, visitor: XmlVisitor, options: ParseOptions = {}): void {
    run(source, visitor, false, options);
}

/** True when `source` is well-formed XML without a DOCTYPE. */
export function isWellFormedXml(source: string): boolean {
    try {
        walkXml(source, {});
        return true;
    } catch {
        return false;
    }
}

function matches(el: XmlElement, local: string | undefined, uri: string | undefined): boolean {
    return (local === undefined || el.local === local) && (uri === undefined || el.uri === uri);
}

/** Child elements, optionally only those with this local name (and namespace URI). */
export function childElements(el: XmlElement, local?: string, uri?: string): XmlElement[] {
    const out: XmlElement[] = [];
    for (const child of el.children) if (child.kind === 'element' && matches(child, local, uri)) out.push(child);
    return out;
}

export function firstChild(el: XmlElement, local?: string, uri?: string): XmlElement | undefined {
    for (const child of el.children) if (child.kind === 'element' && matches(child, local, uri)) return child;
    return undefined;
}

/** The n-th (0-based) child element with this local name (and namespace URI). */
export function nthChild(el: XmlElement, local: string | undefined, n: number, uri?: string): XmlElement | undefined {
    let seen = 0;
    for (const child of el.children) {
        if (child.kind !== 'element' || !matches(child, local, uri)) continue;
        if (seen === n) return child;
        seen += 1;
    }
    return undefined;
}

/** Every element below `el` in document order (not `el` itself), optionally by local name and namespace. */
export function* descendants(el: XmlElement, local?: string, uri?: string): Generator<XmlElement> {
    for (const child of el.children) {
        if (child.kind !== 'element') continue;
        if (matches(child, local, uri)) yield child;
        yield* descendants(child, local, uri);
    }
}

/** An attribute by its qualified name as written ("r:id", "val"). */
export function getAttribute(el: XmlElement, name: string): XmlAttribute | undefined {
    return el.attributes.find((a) => a.name === name);
}

/** An attribute by namespace URI and local name, whatever its prefix. */
export function getAttributeNS(el: XmlElement, uri: string, local: string): XmlAttribute | undefined {
    return el.attributes.find((a) => a.uri === uri && a.local === local);
}

export function attributeValue(el: XmlElement, name: string): string | undefined {
    return getAttribute(el, name)?.value;
}

/** Decoded text of the text and CDATA nodes at or below `node`. */
export function textContent(node: XmlNode): string {
    if (node.kind === 'text' || node.kind === 'cdata') return node.text;
    if (node.kind !== 'element') return '';
    let out = '';
    for (const child of node.children) out += textContent(child);
    return out;
}

/** The prefix a namespace declaration attribute binds ('' for xmlns="..."), or null for another attribute. */
function declaredPrefix(a: XmlAttribute): string | null {
    if (a.name === 'xmlns') return '';
    return a.prefix === 'xmlns' ? a.local : null;
}

/** The namespace URI bound to `prefix` at `el` ('' = the default namespace), or undefined. */
export function namespaceFor(el: XmlElement, prefix: string): string | undefined {
    for (let at: XmlElement | null = el; at; at = at.parent) {
        const decl = at.attributes.find((a) => declaredPrefix(a) === prefix);
        if (decl) return decl.value;
    }
    return undefined;
}

/** The prefix bound to `uri` at `el` ('' for the default namespace), or undefined when none is in scope. */
export function prefixFor(el: XmlElement, uri: string): string | undefined {
    for (let at: XmlElement | null = el; at; at = at.parent) {
        for (const a of at.attributes) {
            const prefix = declaredPrefix(a);
            if (prefix !== null && a.value === uri && namespaceFor(el, prefix) === uri) return prefix;
        }
    }
    return undefined;
}

/** The raw source text of a span. */
export function sliceOf(source: string, span: Span): string {
    return source.slice(span.start, span.end);
}
