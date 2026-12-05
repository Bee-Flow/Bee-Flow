// Claude's thinking mode and budget, as fields of a tier's expanded settings.
// Only Sonnet 4.6 / Opus 4.6 honour budget_tokens: the adaptive-only family
// (Opus 4.7/4.8, Sonnet 5, Fable 5) rejects a manual budget and Haiku has no
// thinking at all, so the callers show this for the others only.
import { Field } from '@/components/shared/SettingsList';
import { TextField } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { useTranslation } from '@/hooks/useTranslation';

interface TierThinkingFieldsProps {
    budgetTokens: number | undefined;
    adaptiveHint: string;
    extendedHint: string;
    onAdaptive: () => void;
    onExtended: () => void;
    onBudget: (value: number | undefined) => void;
}

export default function TierThinkingFields({ budgetTokens, adaptiveHint, extendedHint, onAdaptive, onExtended, onBudget }: TierThinkingFieldsProps) {
    const { t } = useTranslation();
    const extended = !!budgetTokens && budgetTokens > 0;
    return (
        <>
            <Field label={t('admin_ai_config.tier_thinking_mode', 'Thinking Mode')} hint={extended ? extendedHint : adaptiveHint}>
                <SegmentedControl
                    label={t('admin_ai_config.tier_thinking_mode', 'Thinking Mode')}
                    value={extended ? 'extended' : 'adaptive'}
                    onChange={(mode) => (mode === 'extended' ? onExtended() : onAdaptive())}
                    options={[
                        { id: 'adaptive', label: t('admin_ai_config.tier_adaptive', 'Adaptive') },
                        { id: 'extended', label: t('admin_ai_config.tier_extended', 'Extended (fixed budget)') },
                    ]}
                />
            </Field>
            {extended && (
                <Field label={t('admin_ai_config.tier_thinking_budget', 'Thinking Budget')} hint={t('admin_ai_config.tier_budget_hint', 'Tokens reserved for thinking. Must be < Max Tokens.')}>
                    <TextField
                        type="number"
                        value={budgetTokens || ''}
                        onChange={e => {
                            const v = parseInt(e.target.value, 10);
                            onBudget(isNaN(v) || v <= 0 ? undefined : v);
                        }}
                        min={1024} max={64000} step={1024}
                        placeholder="10000"
                        className="w-full"
                    />
                </Field>
            )}
        </>
    );
}
