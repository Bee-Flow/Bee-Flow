/**
 * Edits of the document property parts (core, app, custom) as splices on the
 * part text: the element that changes is rewritten, every other byte stays.
 *
 *   const edit = openProps(pkg, 'core');         the part, created (with its content type and
 *                                                relationship) when the package has none
 *   edit.set(CORE_FIELDS.title, 'Q3 plan')       text of one element, added when missing
 *   edit.clear(spec) / edit.remove(spec)         empty the element / take the element out
 *   edit.setCustom(name, value) / removeCustom(name)
 *   edit.commit()                                the splices applied to the part (nothing when none)
 *
 * Text is written escaped, without characters XML cannot hold. A value that still
 * carries an unresolved privacy placeholder ("[person_1]") is refused: the model
 * must not write a placeholder into a file as if it were the value.
 */
import { cleanText } from './metaText.mts';
import {
    findPropsPart, fieldElement, isLabelProperty, NS, type FieldSpec, type PropsKind,
} from './docProps.mts';
import { OfficeFileError } from './errors.mts';
import type { OoxmlPackage } from './package.mts';
import { REL_TYPES } from './rels.mts';
import {
    childElements, escapeAttribute, escapeText, insertChild, prefixFor, removeNode, replaceInner, setText, stripInvalidXmlChars,
    textContent, type Splice, type XmlDocument, type XmlElement,
} from './xmlSpans.mts';

export type PropertyValue = string | number | boolean;

export interface EditedProperty {
    /** What the file had before; null when the property was not there. */
    before: string | null;
    after: string | null;
    action: 'added' | 'changed' | 'cleared' | 'removed' | 'unchanged';
}

/** An argument the operation cannot carry out; the message is a plain sentence for the person. */
export function refusal(message: string): OfficeFileError {
    return new OfficeFileError('invalid_job', message);
}

/** True when the text holds a privacy placeholder such as "[person_1]" (plain string scan). */
export function hasPlaceholder(text: string): boolean {
    let from = text.indexOf('[');
    while (from >= 0) {
        const to = text.indexOf(']', from);
        if (to < 0) return false;
        if (isPlaceholderName(text.slice(from + 1, to))) return true;
        from = text.indexOf('[', from + 1);
    }
    return false;
}

function isPlaceholderName(name: string): boolean {
    const cut = name.lastIndexOf('_');
    if (cut < 1 || cut === name.length - 1) return false;
    for (let i = 0; i < cut; i += 1) {
        const ch = name[i] as string;
        if (!((ch >= 'a' && ch <= 'z') || ch === '_')) return false;
    }
    for (let i = cut + 1; i < name.length; i += 1) {
        const ch = name[i] as string;
        if (ch < '0' || ch > '9') return false;
    }
    return true;
}

interface PartSpec {
    part: string;
    contentType: string;
    relType: string;
    skeleton: string;
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PART_SPECS: Readonly<Record<PropsKind, PartSpec>> = {
    core: {
        part: 'docProps/core.xml',
        contentType: 'application/vnd.openxmlformats-package.core-properties+xml',
        relType: REL_TYPES.coreProperties,
        skeleton: `${XML_DECLARATION}<cp:coreProperties xmlns:cp="${NS.cp}" xmlns:dc="${NS.dc}" xmlns:dcterms="${NS.dcterms}" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>`,
    },
    app: {
        part: 'docProps/app.xml',
        contentType: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
        relType: REL_TYPES.extendedProperties,
        skeleton: `${XML_DECLARATION}<Properties xmlns="${NS.app}" xmlns:vt="${NS.vt}"></Properties>`,
    },
    custom: {
        part: 'docProps/custom.xml',
        contentType: 'application/vnd.openxmlformats-officedocument.custom-properties+xml',
        relType: REL_TYPES.customProperties,
        skeleton: `${XML_DECLARATION}<Properties xmlns="${NS.custom}" xmlns:vt="${NS.vt}"></Properties>`,
    },
};

const FMTID_CUSTOM = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';

/** A part name for a new property part: the usual one, or the first free variant of it. */
function freeName(pkg: OoxmlPackage, usual: string): string {
    if (!pkg.hasPart(usual)) return usual;
    const dot = usual.lastIndexOf('.');
    for (let n = 1; ; n += 1) {
        const name = `${usual.slice(0, dot)}${n}${usual.slice(dot)}`;
        if (!pkg.hasPart(name)) return name;
    }
}

/** The existing part, or a new empty one linked from the package. */
function ensurePart(pkg: OoxmlPackage, kind: PropsKind): string {
    const existing = findPropsPart(pkg, kind);
    if (existing) return existing;
    const spec = PART_SPECS[kind];
    const name = freeName(pkg, spec.part);
    pkg.addPart(name, spec.skeleton, { contentType: spec.contentType, relationship: { source: '', type: spec.relType } });
    return name;
}

function qualified(root: XmlElement, spec: FieldSpec): { tag: string; declaration: string } {
    const bound = prefixFor(root, spec.uri);
    if (bound !== undefined) return { tag: bound ? `${bound}:${spec.local}` : spec.local, declaration: '' };
    if (spec.prefix === '') return { tag: spec.local, declaration: ` xmlns="${spec.uri}"` };
    return { tag: `${spec.prefix}:${spec.local}`, declaration: ` xmlns:${spec.prefix}="${spec.uri}"` };
}

function textOf(value: string): string {
    return escapeText(stripInvalidXmlChars(value));
}

function valueXml(root: XmlElement, value: PropertyValue): string {
    const bound = prefixFor(root, NS.vt);
    const prefix = bound === undefined ? 'vt' : bound;
    const declaration = bound === undefined ? ` xmlns:vt="${NS.vt}"` : '';
    const tag = (local: string, body: string): string => `<${prefix ? `${prefix}:` : ''}${local}${declaration}>${body}</${prefix ? `${prefix}:` : ''}${local}>`;
    if (typeof value === 'boolean') return tag('bool', value ? 'true' : 'false');
    if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) < 2 ** 31 ? tag('i4', String(value)) : tag('r8', String(value));
    return tag('lpwstr', textOf(value));
}

function propertyName(el: XmlElement): string {
    return el.attributes.find((a) => a.name === 'name')?.value ?? '';
}

export class PropsEdit {
    readonly #pkg: OoxmlPackage;
    readonly part: string;
    readonly #kind: PropsKind;
    readonly #doc: XmlDocument;
    readonly #splices: Splice[] = [];
    /** Elements added at the end of the root, written as one splice (a self-closing root can only be expanded once). */
    readonly #appended: string[] = [];
    #nextPid: number | null = null;

    constructor(pkg: OoxmlPackage, kind: PropsKind) {
        this.#pkg = pkg;
        this.#kind = kind;
        this.part = ensurePart(pkg, kind);
        this.#doc = pkg.readXml(this.part);
    }

    get #root(): XmlElement {
        return this.#doc.root;
    }

    /** The text of the element `spec` names; null when it is not there. */
    get(spec: FieldSpec): string | null {
        const el = fieldElement(this.#root, spec);
        return el ? textContent(el) : null;
    }

    /** Set the element's text (adding the element when missing). */
    set(spec: FieldSpec, value: string): EditedProperty {
        const clean = cleanText(value);
        const el = fieldElement(this.#root, spec);
        if (!el) {
            const { tag, declaration } = qualified(this.#root, spec);
            this.#appended.push(`<${tag}${declaration}>${textOf(clean)}</${tag}>`);
            return { before: null, after: clean, action: 'added' };
        }
        const before = textContent(el);
        if (before === clean) return { before, after: clean, action: 'unchanged' };
        this.#splices.push(setText(this.#doc.source, el, clean));
        return { before, after: clean, action: 'changed' };
    }

    /** Empty the element's text; nothing happens when it is missing or already empty. */
    clear(spec: FieldSpec): EditedProperty {
        const el = fieldElement(this.#root, spec);
        const before = el ? textContent(el) : null;
        if (!el || before === '') return { before, after: before, action: 'unchanged' };
        this.#splices.push(setText(this.#doc.source, el, ''));
        return { before, after: '', action: 'cleared' };
    }

    /** Take the element out; nothing happens when it is missing. */
    remove(spec: FieldSpec): EditedProperty {
        const el = fieldElement(this.#root, spec);
        if (!el) return { before: null, after: null, action: 'unchanged' };
        this.#splices.push(removeNode(el));
        return { before: textContent(el), after: null, action: 'removed' };
    }

    #property(name: string): XmlElement | undefined {
        return childElements(this.#root, 'property', NS.custom).find((el) => propertyName(el) === name);
    }

    /** The custom property names of the part, in order. */
    customNames(): string[] {
        return childElements(this.#root, 'property', NS.custom).map(propertyName);
    }

    #takePid(): number {
        if (this.#nextPid === null) {
            let highest = 1;
            for (const el of childElements(this.#root, 'property', NS.custom)) {
                const pid = Number(el.attributes.find((a) => a.name === 'pid')?.value);
                if (Number.isSafeInteger(pid) && pid > highest) highest = pid;
            }
            this.#nextPid = highest + 1;
        }
        return this.#nextPid++;
    }

    setCustom(name: string, value: PropertyValue): EditedProperty {
        const el = this.#property(name);
        const after = typeof value === 'string' ? cleanText(value) : String(value);
        const xml = valueXml(this.#root, typeof value === 'string' ? after : value);
        if (!el) {
            const bound = prefixFor(this.#root, NS.custom);
            const tag = bound ? `${bound}:property` : 'property';
            const attrs = `fmtid="${FMTID_CUSTOM}" pid="${this.#takePid()}" name="${escapeAttribute(name)}"`;
            this.#appended.push(`<${tag} ${attrs}>${xml}</${tag}>`);
            return { before: null, after, action: 'added' };
        }
        const before = cleanText(textContent(el));
        if (before === after && typeof value === 'string' && childElements(el)[0]?.local === 'lpwstr') return { before, after, action: 'unchanged' };
        this.#splices.push(replaceInner(this.#doc.source, el, xml));
        return { before, after, action: 'changed' };
    }

    removeCustom(name: string): EditedProperty {
        const el = this.#property(name);
        if (!el) return { before: null, after: null, action: 'unchanged' };
        if (isLabelProperty(name)) throw refusal('A sensitivity label is part of the organisation\'s policy and is not removed here.');
        this.#splices.push(removeNode(el));
        return { before: cleanText(textContent(el)), after: null, action: 'removed' };
    }

    /** Remove every custom property for which `keep` is false; returns how many went. */
    removeCustomWhere(keep: (name: string) => boolean): number {
        let removed = 0;
        for (const el of childElements(this.#root, 'property', NS.custom)) {
            if (keep(propertyName(el))) continue;
            this.#splices.push(removeNode(el));
            removed += 1;
        }
        return removed;
    }

    /** Write the splices to the part; true when the part changed. */
    commit(): boolean {
        const splices = this.#appended.length ? [...this.#splices, insertChild(this.#doc.source, this.#root, this.#appended.join(''), 'end')] : this.#splices;
        if (!splices.length) return false;
        this.#pkg.spliceText(this.part, splices);
        return true;
    }

    get kind(): PropsKind {
        return this.#kind;
    }
}

/** The editor of one property part; creates the part when the package has none. */
export function openProps(pkg: OoxmlPackage, kind: PropsKind): PropsEdit {
    return new PropsEdit(pkg, kind);
}

/** The editor of a property part only when the package has it (nothing is created). */
export function openExistingProps(pkg: OoxmlPackage, kind: PropsKind): PropsEdit | null {
    return findPropsPart(pkg, kind) ? new PropsEdit(pkg, kind) : null;
}
