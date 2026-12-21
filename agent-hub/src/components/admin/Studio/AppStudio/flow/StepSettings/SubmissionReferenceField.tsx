import { useState } from 'react';
import { Select } from '@/ui/fields';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import BindingField from '../../inspector/panels/BindingField';
import type { StepSettingsProps } from '../StepSettings.types';

function sources({ definition, formFields }: StepSettingsProps, t: TranslateFn) {
    const choices = new Map<string, string>();
    for (const field of formFields || []) {
        if (field.multiple || !['input_text', 'input_number'].includes(field.type)) continue;
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field.name)) continue;
        choices.set('form.' + field.name, t('studio_business_rules.ref_form', 'Form field · {name}', { name: field.name }));
    }
    for (const v of definition.variables || []) {
        if (v.type !== 'text' && v.type !== 'number') continue;
        choices.set('vars.' + v.name, t('studio_business_rules.ref_variable', 'Variable · {name}', { name: v.label || v.name }));
    }
    return choices;
}

function source(value: unknown, choices: Map<string, string>) {
    if (value === undefined) return '';
    if (value && typeof value === 'object' && 'kind' in value && value.kind === 'formula' && 'expr' in value
        && typeof value.expr === 'string' && choices.has(value.expr)) return value.expr;
    return 'custom';
}

/** The reference belongs to one logical submission and must survive a retry.
 * Never generate a new value when the user runs the action a second time.
 */
export default function SubmissionReferenceField(props: StepSettingsProps) {
    const { step, onChange, definition, node, disabled } = props;
    const { t } = useTranslation();
    const [custom, setCustom] = useState(false);
    const choices = sources(props, t);
    const binding = step.idempotencyKey;
    const selected = custom ? 'custom' : source(binding, choices);
    const choose = (path: string) => {
        setCustom(path === 'custom');
        if (path === 'custom') return;
        const { idempotencyKey: _old, ...rest } = step;
        onChange(path ? { ...rest, idempotencyKey: { kind: 'formula', expr: path } } : rest);
    };
    return <div className="flex flex-col gap-1">
        <label className="flex flex-col gap-1 text-xs font-medium">
            {t('studio_business_rules.ref_label', 'Prevent duplicate submissions')}
            <Select value={selected} disabled={disabled} onChange={event => choose(event.target.value)}>
                <option value="">{t('studio_business_rules.ref_off', 'No submission reference')}</option>
                {[...choices].map(([path, label]) => <option key={path} value={path}>{label}</option>)}
                <option value="custom">{t('studio_business_rules.ref_custom', 'Choose another value')}</option>
            </Select>
        </label>
        <p className="text-xs text-[var(--ui-text-muted)]">
            {t('studio_business_rules.ref_hint', 'Give each transaction a unique reference of up to 200 characters. Keep it the same when retrying. If it already succeeded, the server stops the repeat before writing again.')}
        </p>
        {selected === 'custom' && <BindingField label={t('studio_business_rules.ref_value', 'Submission reference')}
            value={binding} onChange={idempotencyKey => onChange({ ...step, idempotencyKey })}
            definition={definition} node={node} disabled={disabled} compact />}
    </div>;
}
