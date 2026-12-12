import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { numberDraft, numberExample, numberSigns, readNumber } from '@/utils/localeNumber';
import type { NumberProblem } from '@/utils/localeNumber';
import { useFormField } from '../formContext';
import type { BindingInput } from '../resolveBinding.types';
import { Field, INPUT_CLASS, inputStyle } from '../uiBits';
import useValueFrom from '../useValueFrom';
import { useBlurChange } from '../useInputChange';
import { textPartClasses } from '../styleKnobs/text';
import type { NodeProps } from './appNode.types';

/**
 * App Studio runtime — 'input_number'. Spec: server/appStudio/componentSpecs.js.
 *
 * The number is typed as text and read the way the reader's language writes numbers
 * (@/utils/localeNumber): a browser number box reads "12,5" by the browser's own language, not the
 * app's, and either refused it or stored 125. In a Dutch session "12,5" is twelve and a half; a
 * text that reads two ways ("12.5" there) is refused with a sentence that shows how to write it.
 * What cannot be read travels into the form's registration (`invalid`), so the form refuses the
 * submit for the reason already on screen instead of storing nothing.
 *
 * The box is text, so the browser enforces nothing: AppForm turns min and max into ordinary rules
 * (see propRules there) and `required` into its own check, and that is what rejects a value. A
 * screen reader still hears a number box with its bounds (role spinbutton, aria-valuemin/max).
 */

interface InputNumberProps {
    name?: string;
    label?: string;
    min?: number | null;
    max?: number | null;
    step?: number;
    required?: boolean;
    defaultValue?: number | null;
    valueFrom?: BindingInput;
}

/** What the reader is told about a text that is no number. */
function problemText(t: TranslateFn, problem: NumberProblem, locale: string): string {
    if (problem === 'other_signs') {
        return t('studio_apps_runtime.inputs.number_other_signs', 'This is written with the signs of another language. Write decimals with “{decimal}”, such as {example}.', {
            decimal: numberSigns(locale).decimal, example: numberExample(locale),
        });
    }
    if (problem === 'too_long') return t('studio_apps_runtime.inputs.number_too_long', 'This number has more digits than can be kept exactly. Use at most 15 digits.');
    return t('studio_apps_runtime.inputs.not_number', 'Enter a number, such as {example}.', { example: numberExample(locale) });
}

/** Before the first render nothing is shown yet: the form's value is then put in the box. */
const NOT_SHOWN = Symbol('not shown');

/** The form's value as a number, or '' (empty: fails `required`). */
const formNumber = (read: number | null): number | '' => (read === null ? '' : read);

export default function AppInputNumber({ node }: NodeProps<InputNumberProps>) {
    const { t, resolvedLocale } = useTranslation();
    const {
        name, label = t('studio_apps_runtime.inputs.amount', 'Amount'), required = false, defaultValue = null, min = null, max = null,
    } = node.props || {};
    // The problem with what is typed shows once the person leaves the box, not at every key ("-" on its way to "-5").
    const [left, setLeft] = useState(false);
    const [text, setText] = useState(() => numberDraft(defaultValue, resolvedLocale));
    const read = readNumber(text, resolvedLocale);
    const problem = read.ok ? null : problemText(t, read.problem, resolvedLocale);
    const { value, setValue, error } = useFormField<number | ''>({
        name, defaultValue, required, label,
        invalid: !!problem, invalidMessage: problem,
    });
    // The value the box shows. A value set from outside (the form's own, valueFrom, a reset) is
    // shown again as the reader writes it; what the reader typed stays as typed.
    const [shownFor, setShownFor] = useState<unknown>(NOT_SHOWN);
    if (shownFor !== value) {
        setShownFor(value);
        if (!read.ok || read.value !== (value === '' || value === null || value === undefined ? null : Number(value))) {
            setText(numberDraft(value, resolvedLocale));
        }
    }
    // Show the value the record already has (spec: valueFrom) — the same
    // primitive the text and select inputs use, so a panel that corrects a
    // thickness opens ON the thickness instead of next to it.
    useValueFrom(node, setValue);
    const change = useBlurChange(node, name);
    const shownError = error || (left ? problem : null);
    const id = `${node.id}-input`;
    return (
        <Field part="input_number" labelClass={textPartClasses(node.style)} id={id} label={label} required={required} error={shownError}>
            <input
                id={id}
                name={name}
                type="text"
                // A phone's decimal keypad has no minus key: only for a field that cannot go below zero.
                inputMode={typeof min === 'number' && min >= 0 ? 'decimal' : 'text'}
                // A text box that still says it is a number to a screen reader, with its bounds.
                role="spinbutton"
                aria-valuemin={min ?? undefined}
                aria-valuemax={max ?? undefined}
                aria-valuenow={read.ok && read.value !== null ? read.value : undefined}
                value={text}
                spellCheck={false}
                autoComplete="off"
                aria-required={required || undefined}
                aria-invalid={shownError ? true : undefined}
                aria-describedby={shownError ? `${id}-error` : undefined}
                onFocus={() => { if (read.ok) change.focus(formNumber(read.value)); }}
                onBlur={() => { setLeft(true); if (read.ok) change.blur(formNumber(read.value)); }}
                onChange={(e) => {
                    setLeft(false);
                    setText(e.target.value);
                    const next = readNumber(e.target.value, resolvedLocale);
                    // Numbers, not numeric strings; a text that is no number empties the value and
                    // marks the field invalid, so the form says why instead of sending nothing.
                    const v = next.ok ? formNumber(next.value) : '';
                    setShownFor(v);
                    setValue(v);
                }}
                className={`${INPUT_CLASS} bfa-input_number__control`}
                style={inputStyle(shownError)}
            />
        </Field>
    );
}
