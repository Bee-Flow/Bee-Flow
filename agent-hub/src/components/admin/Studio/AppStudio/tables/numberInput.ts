/**
 * A number typed in the tables panel (a cell of the rows view, a pasted cell, a default or a rule
 * of the designer), read the way the person's language writes numbers (@/utils/localeNumber), and
 * the sentence that says why a text is no number: it names the field, and for a text written in
 * another language's signs it shows how this language writes decimals. A whole-number field refuses
 * decimals.
 * Pure: no React.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { numberExample, numberSigns } from '@/utils/localeNumber';
import type { NumberProblem } from '@/utils/localeNumber';

/** A field of the tables panel that takes a number: whole numbers only when its subtype says so. */
export const isWholeNumberField = (field: { type?: unknown; subtype?: unknown } | null | undefined): boolean =>
    field?.type === 'number' && field.subtype === 'integer';

/** The sentence for a typed text that is no number, naming the field. */
export function numberProblemText(t: TranslateFn, problem: NumberProblem, text: string, field: string, locale: string): string {
    if (problem === 'not_whole') return t('studio_apps_tables.write.whole_only', '“{field}” takes whole numbers only, without decimals.', { field });
    if (problem === 'too_long') return t('studio_apps_tables.number.too_long', '“{text}” has more digits than a number can keep exactly. Use at most 15 digits.', { text });
    if (problem === 'not_number') return t('studio_apps_tables.cell.not_number', '“{text}” is not a number', { text });
    const { decimal } = numberSigns(locale);
    return t('studio_apps_tables.number.other_signs', '“{text}” is written with the signs of another language. Write decimals with “{decimal}”, such as {example}.', { text, decimal, example: numberExample(locale) });
}
