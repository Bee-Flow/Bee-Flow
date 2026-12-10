import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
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
 * `min`/`max` are handed to the DOM here for the spinner's bounds, but the form
 * renders with `noValidate`, so the browser enforces nothing — AppForm turns the
 * same two props into ordinary min/max rules (see propRules there) and that is
 * what actually rejects an out-of-range value on submit.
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

function numberValue(input: HTMLInputElement): number | '' {
    return input.value === '' ? '' : Number(input.value);
}

export default function AppInputNumber({ node }: NodeProps<InputNumberProps>) {
    const { t } = useTranslation();
    const {
        name, label = t('studio_apps_runtime.inputs.amount', 'Amount'), min = null, max = null, step = 1,
        required = false, defaultValue = null,
    } = node.props || {};
    // A number input reports value '' for anything the browser calls BAD INPUT
    // ('3,5' in a dot locale, '1e', '1.2.3'), while the box visibly still holds
    // the typed text. Storing that '' silently emptied the field: a required
    // field then said "This field is required." under a control with content in
    // it, and an optional one submitted nothing at all — under a visible
    // "Enter a number", because the message was local to this input and the
    // form never saw it. It travels into the registration now, so the form
    // refuses the submit for the reason already on screen.
    const [badInput, setBadInput] = useState(false);
    const BAD_INPUT_MESSAGE = t('studio_apps_runtime.inputs.bad_number', 'Enter a number — use a dot as the decimal separator.');
    const { value, setValue, error } = useFormField<number | ''>({
        name, defaultValue, required, label,
        invalid: badInput, invalidMessage: BAD_INPUT_MESSAGE,
    });
    // Show the value the record already has (spec: valueFrom) — the same
    // primitive the text and select inputs use, so a panel that corrects a
    // thickness opens ON the thickness instead of next to it.
    useValueFrom(node, setValue);
    const change = useBlurChange(node, name);
    const shownError = error || (badInput ? BAD_INPUT_MESSAGE : null);
    const id = `${node.id}-input`;
    return (
        <Field part="input_number" labelClass={textPartClasses(node.style)} id={id} label={label} required={required} error={shownError}>
            <input
                id={id}
                name={name}
                type="number"
                value={value ?? ''}
                min={min ?? undefined}
                max={max ?? undefined}
                step={step ?? undefined}
                aria-required={required || undefined}
                aria-invalid={shownError ? true : undefined}
                aria-describedby={shownError ? `${id}-error` : undefined}
                onFocus={(e) => change.focus(numberValue(e.currentTarget))}
                onBlur={({ currentTarget }) => {
                    if (!currentTarget.validity.badInput) change.blur(numberValue(currentTarget));
                }}
                onChange={(e) => {
                    setBadInput(!!e.target.validity?.badInput);
                    // Submit numbers, not numeric strings; '' stays empty (fails `required`).
                    setValue(numberValue(e.currentTarget));
                }}
                className={`${INPUT_CLASS} bfa-input_number__control`}
                style={inputStyle(shownError)}
            />
        </Field>
    );
}
