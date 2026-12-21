import { useState } from 'react';
import { Select } from '@/ui/fields';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import BindingField from '../../inspector/panels/BindingField';
import type { AppAction, AppDefinition } from '../../inspector/appDefinition';
import type { StepSettingsProps } from '../StepSettings.types';

function sources(definition: AppDefinition, t: TranslateFn) {
    const variables = (definition.variables || []).filter(v => v?.type === 'record' && v.name);
    return [
        { path: 'item', label: t('studio_business_rules.action_item', 'Row that triggered the action') },
        { path: 'form', label: t('studio_business_rules.action_form', 'Submitted form or edited grid row') },
        { path: 'value', label: t('studio_business_rules.action_value', 'Record sent by a component') },
        ...variables.map(v => ({
            path: 'vars.' + v.name, label: t('studio_business_rules.action_variable', 'Record variable · {name}', { name: v.label || v.name }),
        })),
    ];
}

function formula(value: unknown) {
    if (value && typeof value === 'object' && 'kind' in value && value.kind === 'formula' && 'expr' in value) return value.expr;
}

function sourceOf(step: AppAction, options: { path: string }[]) {
    const id = formula(step.recordId);
    const version = formula(step.expectedUpdatedAt);
    return options.find(o => id === o.path + '.id' && version === o.path + '.updated_at')?.path;
}

/** One source provides both the id and the version that the user actually saw.
 * Existing actions and custom bindings are preserved until someone chooses a source.
 */
export default function VersionedRecordField({ step, onChange, definition, node, disabled }: StepSettingsProps) {
    const { t } = useTranslation();
    const [separate, setSeparate] = useState(false);
    const options = sources(definition, t);
    const source = separate ? undefined : sourceOf(step, options);
    const choose = (path: string) => {
        setSeparate(!path);
        if (!path) return;
        onChange({
            ...step,
            recordId: { kind: 'formula', expr: path + '.id' },
            expectedUpdatedAt: { kind: 'formula', expr: path + '.updated_at' },
        });
    };
    return <>
        <label className="flex flex-col gap-1 text-xs font-medium">
            {t('studio_business_rules.action_record', 'Record and version')}
            <Select value={source || ''} disabled={disabled} onChange={event => choose(event.target.value)}>
                <option value="">{t('studio_business_rules.action_separate', 'Choose separately')}</option>
                {options.map(o => <option key={o.path} value={o.path}>{o.label}</option>)}
            </Select>
        </label>
        <p className="text-xs text-[var(--ui-text-muted)]">
            {t('studio_business_rules.action_hint', 'For approval or release, send the original record ID and version (updated_at) together. The server checks that the record has not changed since review.')}
        </p>
        {!source && <>
            <BindingField label={t('studio_apps_edit.step_settings.field_record', 'Record')} value={step.recordId}
                onChange={recordId => onChange({ ...step, recordId })} definition={definition} node={node} disabled={disabled} />
            <BindingField label={t('studio_business_rules.action_version', 'Loaded record version')} value={step.expectedUpdatedAt}
                onChange={expectedUpdatedAt => onChange({ ...step, expectedUpdatedAt })} definition={definition} node={node} disabled={disabled} compact />
        </>}
    </>;
}
