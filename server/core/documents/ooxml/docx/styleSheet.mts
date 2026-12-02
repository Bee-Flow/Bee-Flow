/**
 * The style sheet of a Word document as the formatting modules need it: every style with its
 * element and its own w:rPr / w:pPr, the document defaults (w:docDefaults), the theme fonts and
 * colours, and what a style resolves to (defaults, then its basedOn chain, then itself).
 *
 *   readStyleSheet(model)          parsed once per inspect or edit (patches of styles.xml share its tree)
 *   resolvedRun(sheet, id)         the run look of a style with everything it inherits
 *   resolvedPara(sheet, id)        the paragraph look of a style with everything it inherits
 *   findStyle(sheet, idOrName, type?)   a style by id or by name, any case
 *   styleLabel(entry)              'Heading1' or 'Heading1 "heading 1"' when the name differs
 */
import type { OoxmlPackage } from '../package.mts';
import { readTheme } from '../pptx/theme.mts';
import type { XmlDocument, XmlElement } from '../xmlSpans.mts';
import { mergePara, mergeRun, readParaLook, readRunLook, type ParaLook, type RunLook, type WordTheme } from './look.mts';
import type { DocxModel } from './model.mts';
import { headingLevel, type WordStyle } from './styles.mts';
import { W_NS, wAttr, wChild, wChildren } from './wordXml.mts';

const THEME_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme';

export interface StyleEntry {
    style: WordStyle;
    el: XmlElement;
    rPr: XmlElement | undefined;
    pPr: XmlElement | undefined;
}

export interface StyleSheet {
    part: string | undefined;
    doc: XmlDocument | undefined;
    theme: WordTheme;
    themePart: string | undefined;
    entries: Map<string, StyleEntry>;
    docDefaults: XmlElement | undefined;
    defaultRPr: XmlElement | undefined;
    defaultPPr: XmlElement | undefined;
    defaultParagraph: string | undefined;
    defaultTable: string | undefined;
}

function themePartOf(pkg: OoxmlPackage): string | undefined {
    const rel = pkg.relationships(pkg.format.mainPart).find((r) => r.type === THEME_REL && !r.external && r.partName);
    const part = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
    return part && pkg.hasPart(part) ? part : undefined;
}

function isDefault(el: XmlElement): boolean {
    return ['1', 'true', 'on'].includes(wAttr(el, 'default') ?? '');
}

export function readStyleSheet(model: DocxModel): StyleSheet {
    const themePart = themePartOf(model.pkg);
    const theme = readTheme(model.pkg, themePart);
    const sheet: StyleSheet = {
        part: model.stylesPart, doc: undefined, theme: { major: theme.major, minor: theme.minor, colors: theme.colors }, themePart,
        entries: new Map(), docDefaults: undefined, defaultRPr: undefined, defaultPPr: undefined, defaultParagraph: undefined, defaultTable: undefined,
    };
    if (!model.stylesPart) return sheet;
    const doc = model.pkg.readXml(model.stylesPart);
    if (doc.root.uri !== W_NS) return sheet;
    sheet.doc = doc;
    sheet.docDefaults = wChild(doc.root, 'docDefaults');
    sheet.defaultRPr = wChild(wChild(sheet.docDefaults, 'rPrDefault'), 'rPr');
    sheet.defaultPPr = wChild(wChild(sheet.docDefaults, 'pPrDefault'), 'pPr');
    for (const el of wChildren(doc.root, 'style')) {
        const style = model.styles.byId.get(wAttr(el, 'styleId') ?? '');
        if (!style) continue;
        sheet.entries.set(style.id, { style, el, rPr: wChild(el, 'rPr'), pPr: wChild(el, 'pPr') });
        if (style.type === 'paragraph' && isDefault(el)) sheet.defaultParagraph = style.id;
        if (style.type === 'table' && isDefault(el)) sheet.defaultTable = style.id;
    }
    return sheet;
}

/** The style chain from the root ancestor down to `id` (loops and missing styles cut it short). */
export function styleChain(sheet: StyleSheet, id: string | undefined): StyleEntry[] {
    const out: StyleEntry[] = [];
    const seen = new Set<string>();
    for (let at = id; at && !seen.has(at); at = sheet.entries.get(at)?.style.basedOn) {
        seen.add(at);
        const entry = sheet.entries.get(at);
        if (!entry) break;
        out.unshift(entry);
    }
    return out;
}

/** The run look of paragraph style `id` (the default paragraph style when none) with what it inherits. */
export function resolvedRun(sheet: StyleSheet, id: string | null | undefined): RunLook {
    let look = readRunLook(sheet.defaultRPr, sheet.theme);
    for (const entry of styleChain(sheet, id ?? sheet.defaultParagraph)) look = mergeRun(look, readRunLook(entry.rPr, sheet.theme));
    return look;
}

/** The paragraph look of paragraph style `id` (the default paragraph style when none) with what it inherits. */
export function resolvedPara(sheet: StyleSheet, id: string | null | undefined): ParaLook {
    let look = readParaLook(sheet.defaultPPr);
    for (const entry of styleChain(sheet, id ?? sheet.defaultParagraph)) look = mergePara(look, readParaLook(entry.pPr));
    return look;
}

/** The run look a character style adds (its own chain, without the defaults). */
export function characterRun(sheet: StyleSheet, id: string): RunLook {
    let look: RunLook = {};
    for (const entry of styleChain(sheet, id)) look = mergeRun(look, readRunLook(entry.rPr, sheet.theme));
    return look;
}

/** A style by id or name (any case), optionally of one type. */
export function findStyle(sheet: StyleSheet, idOrName: string, type?: string): StyleEntry | undefined {
    const all = [...sheet.entries.values()].filter((e) => !type || e.style.type === type);
    const lower = idOrName.trim().toLowerCase();
    return all.find((e) => e.style.id === idOrName)
        ?? all.find((e) => e.style.id.toLowerCase() === lower || e.style.name.toLowerCase() === lower)
        ?? all.find((e) => e.style.id.toLowerCase() === lower.split(' ').join(''));
}

/** 'Heading1' or 'Heading1 "heading 1"' when the name says more than the id. */
export function styleLabel(entry: StyleEntry | undefined, id: string): string {
    const name = entry?.style.name;
    return name && name.split(' ').join('').toLowerCase() !== id.toLowerCase() ? `${id} "${name}"` : id;
}

/** The heading level of a paragraph style (1-9), or null. */
export function styleHeading(model: DocxModel, id: string | undefined): number | null {
    return headingLevel(model.styles, id ?? null, undefined);
}
