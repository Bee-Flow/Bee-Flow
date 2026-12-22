import { useId } from 'react';
import { Field } from '@/components/shared/SettingsList';
import { useTranslation } from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';
import type { ServiceTier } from './tierTypes';

interface SpeedFieldProps {
    options?: readonly ServiceTier[];
    value?: ServiceTier;
    onChange: (value: ServiceTier | undefined) => void;
}

export default function SpeedField({ options = [], value, onChange }: SpeedFieldProps) {
    const { t } = useTranslation();
    const id = useId();
    if (!options.length && !value) return null;

    const labels: Record<ServiceTier, string> = {
        default: t('ai_model_setup.speed_standard', 'Standard'),
        fast: t('ai_model_setup.speed_fast', 'Fast'),
        ultrafast: t('ai_model_setup.speed_ultrafast', 'Ultrafast'),
    };
    const hintId = `${id}-hint`;
    return (
        <Field
            label={t('ai_model_setup.speed_label', 'Speed')}
            htmlFor={id}
            hint={<span id={hintId}>{t('ai_model_setup.speed_hint', 'Higher speeds may cost more or use more of your allowance.')}</span>}
        >
            <Select
                id={id}
                aria-describedby={hintId}
                value={value ?? ''}
                onChange={event => onChange(options.find(option => option === event.target.value))}
                wrapperClassName="w-full"
            >
                <option value="">{t('ai_model_setup.speed_provider_default', 'Provider default')}</option>
                {value && !options.includes(value) && (
                    <option value={value} disabled>
                        {t('ai_model_setup.speed_unavailable', '{speed} (unavailable)', { speed: labels[value] })}
                    </option>
                )}
                {options.map(option => <option key={option} value={option}>{labels[option]}</option>)}
            </Select>
        </Field>
    );
}
