/**
 * An answer cites per claim as "claim ([Site](url))." or "claim [[A](u); [B](v)]." Once those links are drawn as
 * chips (./SourceChip.tsx), the brackets and separators around them only add noise: "claim ( ⟨chip⟩ , ⟨chip⟩ )."
 * This rehype step drops them when a group of links stands alone inside one pair of brackets and EVERY link of the
 * group is drawn as a chip, so the line reads "claim ⟨chip⟩ ⟨chip⟩." Anything else (a link that is not a source, a
 * word beside the links) stays exactly as written.
 *
 * It works on the parsed tree and only edits text nodes; the link nodes keep their positions in the markdown, so the
 * chip rule (citedSource in ./answerSources.ts, which reads those positions) decides for this step and for the link
 * renderer alike. A group that is still streaming in has no closing bracket yet and is left alone until it has one.
 *
 *   citationBrackets(sources)   the rehype plugin for an answer with these sources
 */
import { BRACKET_PAIRS, citedSource, trimSeparatorsEnd, trimSeparatorsStart } from './answerSources';
import type { WebSearchSource } from './webResultsModel';

/** The part of a hast node this step reads; structural, so it needs no hast types. */
interface TreeNode {
    type: string;
    value?: string;
    tagName?: string;
    properties?: { href?: unknown };
    children?: TreeNode[];
    position?: { start?: { offset?: number }; end?: { offset?: number } };
}

type IsChip = (link: TreeNode) => boolean;

const isText = (node: TreeNode | undefined): node is TreeNode & { value: string } => node?.type === 'text' && typeof node.value === 'string';
const isLink = (node: TreeNode | undefined): boolean => node?.type === 'element' && node.tagName === 'a';
const isSeparator = (node: TreeNode | undefined): boolean => isText(node) && trimSeparatorsStart(node.value) === '';

function textOf(node: TreeNode): string {
    if (isText(node)) return node.value;
    return (node.children ?? []).map(textOf).join('');
}

/** The closing bracket the text before a group opens with, or null when it does not end in an opening bracket. */
function openerOf(node: TreeNode | undefined): string | null {
    if (!isText(node)) return null;
    return BRACKET_PAIRS[trimSeparatorsEnd(node.value).slice(-1)] ?? null;
}

/**
 * The group that opens at children[at]: the links one after the other (only separators between them) and the index
 * of the text that closes it. Null when there is no complete group there.
 */
function groupAt(children: TreeNode[], at: number): { links: number[]; close: number } | null {
    const closer = openerOf(children[at]);
    if (!closer) return null;
    const links: number[] = [];
    let i = at + 1;
    while (isLink(children[i])) {
        links.push(i);
        i += isSeparator(children[i + 1]) && isLink(children[i + 2]) ? 2 : 1;
    }
    const close = children[i];
    if (!links.length || !isText(close) || !trimSeparatorsStart(close.value).startsWith(closer)) return null;
    return { links, close: i };
}

/** Removes the brackets and separators of every all-chip group among these siblings. */
function dropGroupBrackets(children: TreeNode[], isChip: IsChip): void {
    let at = 0;
    while (at < children.length) {
        const group = groupAt(children, at);
        if (!group || !group.links.every((i) => isChip(children[i]))) {
            at += 1;
            continue;
        }
        const open = children[at] as TreeNode & { value: string };
        const close = children[group.close] as TreeNode & { value: string };
        const before = trimSeparatorsEnd(open.value).slice(0, -1).trimEnd();
        // A small gap between the claim and its chips; nothing at the very start of a paragraph.
        open.value = before || at > 0 ? `${before} ` : '';
        close.value = trimSeparatorsStart(close.value).slice(1);
        const kept = group.links.map((i) => children[i]);
        children.splice(at + 1, group.close - at - 1, ...kept);
        // The closing text can open the next group: "([A](u)), then ([B](v))".
        at += kept.length + 1;
    }
}

function walk(node: TreeNode, isChip: IsChip): void {
    if (!node.children || isLink(node)) return;
    dropGroupBrackets(node.children, isChip);
    for (const child of node.children) walk(child, isChip);
}

/** The rehype plugin for an answer with these sources; the markdown it reads is the one the tree was parsed from. */
export function citationBrackets(sources: readonly WebSearchSource[]) {
    return function rehypeCitationBrackets() {
        return (tree: TreeNode, file: { value?: unknown }) => {
            const markdown = typeof file.value === 'string' ? file.value : undefined;
            const isChip: IsChip = (link) => {
                const href = typeof link.properties?.href === 'string' ? link.properties.href : undefined;
                const position = link.position;
                return !!citedSource(sources, { text: textOf(link), href, markdown, start: position?.start?.offset, end: position?.end?.offset });
            };
            walk(tree, isChip);
        };
    };
}
