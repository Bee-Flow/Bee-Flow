/**
 * What document_download pdf tells the model (./documentPdfDelivery.mts): facts as `key: value` lines, never a
 * sentence the model could hand on as its answer, and never a request to ask the person for another message.
 *
 *   deliveredMessage(…)   the PDF is the card in the chat; what the checks found; how many renders are left; next step
 *   keptMessage(…)        this render is worse than the version the person has: that version stays, the document
 *                         was put back to it
 *   limitMessage(…)       no render left for this document in this turn: the delivered version stands
 */

export interface DeliveredFacts {
    name: string;
    pages: number;
    /** Problems the check against the original and the layout check found. */
    problems: number;
    left: number;
    canLook: boolean;
    language: string;
}

const quoted = (name: string, version?: number): string => `"${name}"${version ? ` version ${version}` : ''}`;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function nextLine({ problems, left, canLook }: DeliveredFacts): string {
    if (left <= 0) return 'next: none for this document in this turn (no render left); this PDF is the delivered one: name what layoutWarnings and check still list';
    if (problems) return 'next: put right what check and layoutWarnings list with document_edit (values verbatim from the original), then document_download';
    return canLook ? 'next: look at the pages once with view_file_pages; fix overflow, picture size or a nearly empty last page with document_edit and download again if needed'
        : 'next: answer (no page pictures in this turn: do not say anything about how it looks)';
}

export function deliveredMessage(facts: DeliveredFacts): string {
    const left = Number.isFinite(facts.left) ? String(Math.max(0, facts.left)) : 'no limit';
    return [
        `card: ${quoted(facts.name)} (${plural(facts.pages, 'page')}) is in the chat with Open and Download; no link, not Documents`,
        `checks: ${facts.problems ? `${plural(facts.problems, 'problem')} (check, layoutWarnings)` : 'nothing to put right'}`,
        `renders_left: ${left} for this document in this turn`,
        nextLine(facts),
        `answer_in: ${facts.language}; what improved and what was kept; places on pages only from "pages"; "word for word" only when check.wordForWord`,
    ].join('\n');
}

export interface KeptFacts {
    name: string;
    version: number;
    regression: readonly string[];
    restored: boolean;
    left: number;
    language: string;
}

export function keptMessage(facts: KeptFacts): string {
    const left = Number.isFinite(facts.left) ? Math.max(0, facts.left) : Infinity;
    return [
        `outcome: not delivered; this render is worse than ${quoted(facts.name, facts.version)} (${facts.regression.join('; ')})`,
        `delivered: ${quoted(facts.name, facts.version)}, unchanged; its card stands`,
        `document: ${facts.restored ? `put back to the content of ${quoted(facts.name, facts.version)}` : `not put back (it holds the worse change); undo it with document_edit before another render`}`,
        `renders_left: ${Number.isFinite(left) ? left : 'no limit'} for this document in this turn`,
        left > 0 ? 'next: make the change again in a way that keeps the layout, then document_download; or answer'
            : 'next: answer; the delivered version stands',
        `answer_in: ${facts.language}; the first sentence says that ${quoted(facts.name, facts.version)} stays the delivered PDF and why`,
    ].join('\n');
}

export function limitMessage(used: number, delivered: { name: string; version: number } | null, language: string): string {
    return [
        `render_limit: ${used} of ${used} PDFs of this document made in this turn; no render made`,
        delivered ? `delivered: ${quoted(delivered.name, delivered.version)} stands as it is (see facts)` : 'delivered: none in this conversation',
        'next: answer from the facts of the delivered version and the latest layoutWarnings; no offer to make it again',
        `answer_in: ${language}`,
    ].join('\n');
}
