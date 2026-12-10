import useTranslation from '@/hooks/useTranslation';
import { useFormField } from '../formContext';
import type { BindingInput } from '../resolveBinding.types';
import { Field, INPUT_CLASS, inputStyle } from '../uiBits';
import useValueFrom from '../useValueFrom';
import { useBlurChange } from '../useInputChange';
import { textPartClasses } from '../styleKnobs/text';
import type { NodeProps } from './appNode.types';

/** App Studio runtime — 'input_text'. Spec: server/appStudio/componentSpecs.js. */

interface InputTextProps {
    name?: string;
    label?: string;
    placeholder?: string | null;
    required?: boolean;
    defaultValue?: string | null;
    inputType?: string;
    valueFrom?: BindingInput;
}

export default function AppInputText({ node }: NodeProps<InputTextProps>) {
    const { t } = useTranslation();
    const {
        name, label = t('studio_apps_runtime.inputs.text', 'Text'), placeholder = null, required = false,
        defaultValue = null, inputType = 'text',
    } = node.props || {};
    const { value, setValue, error } = useFormField<string>({ name, defaultValue, required, label });
    useValueFrom(node, setValue);
    const change = useBlurChange(node, name);
    const id = `${node.id}-input`;
    return (
        <Field part="input_text" labelClass={textPartClasses(node.style)} id={id} label={label} required={required} error={error}>
            <input
                id={id}
                name={name}
                type={['text', 'email', 'url'].includes(inputType) ? inputType : 'text'}
                value={value ?? ''}
                placeholder={placeholder || undefined}
                aria-required={required || undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onFocus={(e) => change.focus(e.currentTarget.value)}
                onBlur={(e) => change.blur(e.currentTarget.value)}
                onChange={(e) => setValue(e.target.value)}
                className={`${INPUT_CLASS} bfa-input_text__control`}
                style={inputStyle(error)}
            />
        </Field>
    );
}
