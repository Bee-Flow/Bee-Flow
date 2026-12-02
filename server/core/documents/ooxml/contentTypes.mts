/**
 * The content types part ([Content_Types].xml) of an Office package: the type of
 * every part, by an Override for that part or a Default for its extension.
 *
 *   parseContentTypes(text)                       the Defaults and Overrides
 *   contentTypeOf(types, partName)                Override first, then the Default of the extension
 *   withOverride(text, partName, contentType)     the text with the part's Override added or changed
 *   withDefault(text, extension, contentType)     the text with a Default for the extension, added once
 *   withoutOverride(text, partName)               the text without the part's Override
 *
 * Edits are splices: every other byte of the part stays as it was. Part names
 * here are without the leading "/" (as the zip names them); the part writes them
 * with it.
 */
import { officeError } from './errors.mts';
import { extensionOf, fromPartUri, partKey, toPartUri } from './partNames.mts';
import {
    applySplices, attributeValue, childElements, escapeAttribute, insertAfter, insertChild, parseXml, removeNode,
    setAttribute, type XmlElement,
} from './xmlSpans.mts';

export const CONTENT_TYPES_PART = '[Content_Types].xml';
export const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

export interface ContentTypeOverride {
    /** Without the leading "/". */
    partName: string;
    contentType: string;
}

export interface ContentTypes {
    /** Extension (lower case, no dot) to content type. */
    defaults: Map<string, string>;
    /** partKey(name) to the Override. */
    overrides: Map<string, ContentTypeOverride>;
}

function typesRoot(text: string): { source: string; root: XmlElement } {
    const doc = parseXml(text, { partName: CONTENT_TYPES_PART });
    if (doc.root.local !== 'Types') throw officeError('not_office', 'content types root is not <Types>');
    return { source: doc.source, root: doc.root };
}

export function parseContentTypes(text: string): ContentTypes {
    const { root } = typesRoot(text);
    const defaults = new Map<string, string>();
    const overrides = new Map<string, ContentTypeOverride>();
    for (const el of childElements(root, 'Default')) {
        const ext = attributeValue(el, 'Extension');
        const type = attributeValue(el, 'ContentType');
        if (ext && type) defaults.set(ext.toLowerCase(), type);
    }
    for (const el of childElements(root, 'Override')) {
        const uri = attributeValue(el, 'PartName');
        const type = attributeValue(el, 'ContentType');
        if (uri && type) overrides.set(partKey(fromPartUri(uri)), { partName: fromPartUri(uri), contentType: type });
    }
    return { defaults, overrides };
}

export function contentTypeOf(types: ContentTypes, partName: string): string | undefined {
    return types.overrides.get(partKey(partName))?.contentType ?? types.defaults.get(extensionOf(partName));
}

function overrideElement(root: XmlElement, partName: string): XmlElement | undefined {
    const key = partKey(partName);
    return childElements(root, 'Override').find((el) => partKey(fromPartUri(attributeValue(el, 'PartName') || '')) === key);
}

function childTag(root: XmlElement, local: string): string {
    return root.prefix ? `${root.prefix}:${local}` : local;
}

/** The text with an Override for `partName` set to `contentType`. */
export function withOverride(text: string, partName: string, contentType: string): string {
    const { source, root } = typesRoot(text);
    const existing = overrideElement(root, partName);
    if (existing) return applySplices(source, [setAttribute(source, existing, 'ContentType', contentType)]);
    const xml = `<${childTag(root, 'Override')} PartName="${escapeAttribute(toPartUri(partName))}" ContentType="${escapeAttribute(contentType)}"/>`;
    return applySplices(source, [insertChild(source, root, xml, 'end')]);
}

/**
 * The text with a Default for `extension` (no dot) giving `contentType`, added once: unchanged when the
 * extension already has a Default, whatever its type (a part whose type differs needs an Override).
 * A new Default goes after the last one, or first in <Types> when there is none.
 */
export function withDefault(text: string, extension: string, contentType: string): string {
    const ext = extension.toLowerCase();
    const { source, root } = typesRoot(text);
    const defaults = childElements(root, 'Default');
    if (defaults.some((el) => (attributeValue(el, 'Extension') ?? '').toLowerCase() === ext)) return source;
    const xml = `<${childTag(root, 'Default')} Extension="${escapeAttribute(ext)}" ContentType="${escapeAttribute(contentType)}"/>`;
    const last = defaults.at(-1);
    return applySplices(source, [last ? insertAfter(last, xml) : insertChild(source, root, xml, 'start')]);
}

/** The text without the Override for `partName` (unchanged when there is none). */
export function withoutOverride(text: string, partName: string): string {
    const { source, root } = typesRoot(text);
    const existing = overrideElement(root, partName);
    return existing ? applySplices(source, [removeNode(existing)]) : source;
}
