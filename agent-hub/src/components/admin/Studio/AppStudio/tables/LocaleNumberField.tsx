import { useState } from 'react';

import FormField from '@/components/shared/FormField';
import useTranslation from '@/hooks/useTranslation';

import { INPUT_CLS } from '../inspector/panels/kit';
import { isWholeNumberField, numberProblemText } from './numberInput';
import { numberDraft, readNumber } from '@/utils/localeNumber';

/**
 * A number the person types in the table designer (a default, a minimum, a number of decimals),
 * read the way their language writes numbers (@/utils/localeNumber). What cannot be read is not passed
 * on: the field says why under it, naming the field, and the value stays as it was until the text
 * reads as a number.
 */
export interface LocaleNumberFieldProps {
    label: string;
    /** A number; a default stored as text is shown as it is (and says so when it is no number). */
    value: number | string | null | undefined;
    onChange: (value: number | null) => void;
    /** Whole numbers only (a count of characters, of decimals). */
    integer?: boolean;
    disabled?: boolean;
}

export default function LocaleNumberField({ label, value, onChange, integer = false, disabled = false }: LocaleNumberFieldProps) {
    const { t, resolvedLocale } = useTranslation();
    const [text, setText] = useState(() => numberDraft(value, resolvedLocale));
    const [shownFor, setShownFor] = useState<number | string | null | undefined>(value);
    // A value changed from outside (another field, an undo): its text is shown again.
    if (shownFor !== value) {
        const read = readNumber(text, resolvedLocale, { integer });
        if (!read.ok || read.value !== (value === '' || value === null || value === undefined ? null : Number(value))) setText(numberDraft(value, resolvedLocale));
        setShownFor(value);
    }
    const read = readNumber(text, resolvedLocale, { integer });
    const problem = read.ok ? null : numberProblemText(t, read.problem, text.trim(), label, resolvedLocale);
    return (
        <FormField label={label} error={problem ?? undefined}>
            <input
                type="text"
                inputMode={integer ? 'numeric' : 'decimal'}
                className={INPUT_CLS}
                value={text}
                aria-label={label}
                aria-invalid={problem ? true : undefined}
                disabled={disabled}
                spellCheck={false}
                onChange={(e) => {
                    setText(e.target.value);
                    const next = readNumber(e.target.value, resolvedLocale, { integer });
                    if (next.ok) { setShownFor(next.value); onChange(next.value); }
                }}
            />
        </FormField>
    );
}

/** Under the type picker of a whole-number field: what a row value with decimals gets (it is refused). */
export function WholeNumberHint({ field }: { field: { type?: unknown; subtype?: unknown } }) {
    const { t } = useTranslation();
    if (!isWholeNumberField(field)) return null;
    return (
        <span className="text-[11px] font-normal text-[var(--text-tertiary)]" data-testid="whole-number-hint">
            {t('studio_apps_tables.designer.whole_only_hint', 'Whole numbers only: a value with decimals is refused.')}
        </span>
    );
}
