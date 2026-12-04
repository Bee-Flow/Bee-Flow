import type { LimitFieldDef } from '../constants';
import { Field, NumberInput } from './Input';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';

export type LimitValue = number | '' | null;

interface LimitFieldProps {
    field: LimitFieldDef;
    value: LimitValue | undefined;
    onChange: (value: LimitValue) => void;
    planDefault?: number | null;
    showOverride?: boolean;
}

export function LimitField({ field, value, onChange, planDefault, showOverride = false }: LimitFieldProps) {
    const { t } = useTranslation();
    const isOverridden = value !== null && value !== undefined;
    const placeholder = planDefault != null
        ? t('admin_subscriptions.limit_plan_default', 'Plan: {value}', { value: planDefault.toLocaleString() })
        : t('admin_subscriptions.limit_unlimited', 'Unlimited');

    return (
        <Field
            label={
                <span className="inline-flex w-full items-center gap-2">
                    <span>{field.label}</span>
                    {showOverride && (
                        <Button
                            variant={isOverridden ? 'secondary' : 'ghost'}
                            size="sm"
                            onClick={e => { e.preventDefault(); onChange(isOverridden ? null : (planDefault ?? '')); }}
                            className="ml-auto"
                        >
                            {isOverridden ? t('admin_subscriptions.limit_override_on', 'Override ✓') : t('admin_subscriptions.limit_override', 'Override')}
                        </Button>
                    )}
                </span>
            }
            className="mb-4"
        >
            <NumberInput
                value={value}
                onChange={onChange}
                placeholder={placeholder}
                step={field.type === 'currency' ? '0.01' : '1'}
                allowDecimal={field.type === 'currency'}
                disabled={showOverride && !isOverridden}
            />
        </Field>
    );
}
