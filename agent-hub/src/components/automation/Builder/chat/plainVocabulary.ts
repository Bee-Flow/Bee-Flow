/**
 * The plain vocabulary of the automation builder's assistant column (design
 * point 8, F17): the table the panel reads the builder's own terms through
 * (plainWords.ts), and the helper that names step ids in the server's text.
 */
import { humanizeIssueText } from '../flow/displayHelpers';
import { fieldTailLabel } from '../mapping/refTokens';
import { plainTerm } from './plainWords';
import type { PlainTranslator, StepLabels } from './plainWords';

export { describeBinding, fieldPathLabel, plainTerm, stepLabelsOf } from './plainWords';
export type { PlainTerm, StepLabels } from './plainWords';

/**
 * Text the server wrote for the model (a refusal, a fix hint) as the panel
 * shows it: known step ids become their labels and references read in
 * words. Unknown ids stay — there is no name to put in their place.
 */
export function plainText(text: string | null, labels: StepLabels | null, t: PlainTranslator | null = null): string | null {
    if (!text || !labels?.size) return text;
    // Only `steps.<id>.output…` is rewritten as a reference: the bare word
    // "trigger" is ordinary prose in these sentences.
    const refs = text.replace(/`?steps\.([A-Za-z0-9_-]+)\.output((?:\.[A-Za-z0-9_]+|\[[^\]]*\])*)`?/g, (whole, id: string, tail: string) => {
        const label = labels.get(id);
        if (!label) return whole;
        const field = tail ? fieldTailLabel(tail.replace(/^\./, '')) : '';
        return field ? plainTerm('field_from', t, { field, source: `"${label}"` }) : `"${label}"`;
    });
    return humanizeIssueText(refs, labels) || refs;
}
