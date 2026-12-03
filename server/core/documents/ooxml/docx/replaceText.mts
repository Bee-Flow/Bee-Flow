/**
 * replace_text over a list of paragraphs (Word stories, slide shapes, notes):
 * every match of plain text in the reader's text of each paragraph is planned
 * as a replacement, and every match that cannot change is reported with the
 * reason. Shared by docx/edit.mts and pptx/edit.mts.
 *
 *   findAll(text, find, { matchCase, wholeWord })   plain string search (no pattern syntax) over
 *                                                   the reader's text of ../runText.mts
 */
import { blockedBy, type Boundary, type ParagraphText } from '../runText.mts';
import { stripInvalidXmlChars } from '../xmlSpans.mts';
import { excerpt, textField, type EditPlan } from './editPlan.mts';

/** Why a span cannot change, as a sentence. */
export const BOUNDARY_REASONS: Readonly<Record<Boundary, string>> = Object.freeze({
    field: 'The text is part of a field (such as a page number, a date or a table of contents) that the application fills in itself.',
    hyperlink: 'The text runs across the edge of a hyperlink.',
    'content control': 'The text runs across the edge of a content control.',
    'tracked change': 'The text runs across a tracked change.',
    bookmark: 'The text runs across a bookmark.',
    comment: 'The text runs across the start or end of a comment.',
    object: 'The text runs across a picture, symbol or other object.',
});

function fold(text: string): string {
    let out = '';
    for (const ch of text) {
        const lower = ch.toLowerCase();
        out += lower.length === ch.length ? lower : ch;
    }
    return out;
}

function isWordChar(ch: string | undefined): boolean {
    if (ch === undefined) return false;
    return ch.toLowerCase() !== ch.toUpperCase() || (ch >= '0' && ch <= '9') || ch === '_';
}

/** Every non-overlapping occurrence of `find` in `text`, left to right. */
export function findAll(text: string, find: string, options: { matchCase?: boolean; wholeWord?: boolean } = {}): Array<{ start: number; end: number }> {
    if (!find) return [];
    const haystack = options.matchCase ? text : fold(text);
    const needle = options.matchCase ? find : fold(find);
    const out: Array<{ start: number; end: number }> = [];
    let at = haystack.indexOf(needle);
    while (at >= 0) {
        const end = at + needle.length;
        const whole = !options.wholeWord || (!isWordChar(text[at - 1]) && !isWordChar(text[end]));
        if (whole) out.push({ start: at, end });
        at = haystack.indexOf(needle, whole ? end : at + 1);
    }
    return out;
}

export interface SearchParagraph {
    part: string;
    source: string;
    pt: ParagraphText;
    /** How a report names the place ("paragraph p4@…", "slide 2, shape \"Title 1\""). */
    where: string;
}

export interface ReplaceOutcome {
    found: number;
    changed: number;
    /** The paragraphs a replacement was planned in. */
    paragraphs: SearchParagraph[];
}

export interface ReplaceArgs {
    find: string;
    replace: string;
    matchCase: boolean;
    wholeWord: boolean;
}

/** find / replace / matchCase / wholeWord of an operation, or a sentence. */
export function replaceArgs(op: Record<string, unknown>, i: number): ReplaceArgs | { error: string } {
    const find = textField(op, 'find', i);
    if (typeof find !== 'string') return find;
    const replace = textField(op, 'replace', i, { allowEmpty: true });
    if (typeof replace !== 'string') return replace;
    return { find, replace: stripInvalidXmlChars(replace), matchCase: op.matchCase === true, wholeWord: op.wholeWord === true };
}

/** Plan one match; true when it will change. A conflict with another operation fails the edit. */
function planMatch(plan: EditPlan, i: number, p: SearchParagraph, m: { start: number; end: number }, args: ReplaceArgs): boolean {
    const blocked = blockedBy(p.pt, m.start, m.end);
    const planned = blocked ? null : plan.replace(p, { ...m, text: args.replace }, i);
    if (planned && planned !== 'overlap') {
        if (!plan.errors.some((e) => e.message === planned)) plan.fail(planned, i);
        return false;
    }
    if (!blocked && !planned) return true;
    const reason = blocked ? BOUNDARY_REASONS[blocked] : 'An earlier operation already replaces part of this text.';
    plan.notChanged.push({ i, where: p.where, text: excerpt(p.pt.text, m.start, m.end), reason });
    return false;
}

export function replaceAcross(plan: EditPlan, i: number, paragraphs: readonly SearchParagraph[], args: ReplaceArgs): ReplaceOutcome {
    const outcome: ReplaceOutcome = { found: 0, changed: 0, paragraphs: [] };
    for (const p of paragraphs) {
        const matches = findAll(p.pt.text, args.find, args);
        const changed = matches.filter((m) => planMatch(plan, i, p, m, args)).length;
        outcome.found += matches.length;
        outcome.changed += changed;
        if (changed) outcome.paragraphs.push(p);
    }
    return outcome;
}

export function replaceSummary(args: ReplaceArgs, outcome: ReplaceOutcome): string {
    if (!outcome.found) return `No match for "${args.find}".`;
    const noun = outcome.found === 1 ? 'match' : 'matches';
    if (outcome.changed === outcome.found) return `Replaced ${outcome.found} ${noun} of "${args.find}".`;
    return `Replaced ${outcome.changed} of ${outcome.found} ${noun} of "${args.find}"; the others could not be changed (see notChanged).`;
}
