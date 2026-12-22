// The expanded settings of one custom tier: where it is offered, token limit,
// temperature and the reasoning controls. Same state and handlers as before.
import { CUSTOM_TIER_DEFAULTS, TASK_TYPES } from './constants';
import { clampToEfforts, getModelMeta, isClaudeAdaptiveOnly, isClaudeReasoning, isGpt5, isGpt5Pro, openAIEffortOptions, stampedEffortOptions } from './modelMeta';
import TierThinkingFields from './TierThinkingFields';
import MaxTokensField from './MaxTokensField';
import SpeedField from './SpeedField';
import type { CustomTier, ServiceTier } from './tierTypes';
import type { CustomTiersState } from './useCustomTiers';
import { FieldGrid, Field } from '@/components/shared/SettingsList';
import { Select, TextField } from '@/ui/fields';
import { FilterChip } from '@/ui/FilterChip';
import { cx, TEXT_SM } from '@/ui/cx';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

interface CustomTierSettingsProps {
    tier: CustomTier;
    stampedEfforts: string[] | null;
    speedOptions?: ServiceTier[];
    /** The selected model's output ceiling, when the server knows it. */
    modelMax: number | null;
    reasoningCapable: (id: string) => boolean;
    updateCustomTier: CustomTiersState['updateCustomTier'];
    toggleCustomTaskType: CustomTiersState['toggleCustomTaskType'];
}

const OPENAI_LABELS = (t: TranslateFn): Record<string, string> => ({
    none: t('admin_ai_config.tier_eff_none', 'None (disabled)'),
    xhigh: t('admin_ai_config.tier_eff_xhigh', 'xHigh'),
    low: t('admin_ai_config.tier_eff_low', 'Low'),
    medium: t('admin_ai_config.tier_eff_medium', 'Medium'),
    high: t('admin_ai_config.tier_eff_high', 'High'),
    max: t('admin_ai_config.tier_eff_max', 'Max'),
});

function CustomEffortOptions({ tier, stampedEfforts }: { tier: CustomTier; stampedEfforts: string[] | null }) {
    const { t } = useTranslation();
    if (isGpt5Pro(tier.modelId)) return <option value="high">{t('admin_ai_config.tier_eff_pro_locked', 'High (pro: locked)')}</option>;
    if (stampedEfforts) return <>{stampedEffortOptions(stampedEfforts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>;
    if (isClaudeReasoning(tier.modelId)) {
        const adaptive = isClaudeAdaptiveOnly(tier.modelId);
        return (
            <>
                <option value="none">{t('admin_ai_config.tier_eff_none', 'None (disabled)')}</option>
                <option value="low">{t('admin_ai_config.tier_eff_low', 'Low')}</option>
                <option value="medium">{t('admin_ai_config.tier_eff_medium', 'Medium')}</option>
                <option value="high">{t('admin_ai_config.tier_eff_high', 'High')}</option>
                {adaptive && <option value="xhigh">{t('admin_ai_config.tier_eff_xhigh', 'xHigh')}</option>}
                {adaptive && <option value="max">{t('admin_ai_config.tier_eff_max', 'Max')}</option>}
            </>
        );
    }
    /* OpenAI: the effort vocabulary differs per generation. */
    const labels = OPENAI_LABELS(t);
    return <>{openAIEffortOptions(tier.modelId).map(([value, label]) => <option key={value} value={value}>{labels[value] ?? label}</option>)}</>;
}

function CustomReasoningFields({ tier, stampedEfforts, updateCustomTier }: Pick<CustomTierSettingsProps, 'tier' | 'stampedEfforts' | 'updateCustomTier'>) {
    const { t } = useTranslation();
    return (
        <>
            <Field label={isClaudeReasoning(tier.modelId) ? t('admin_ai_config.tier_thinking_effort', 'Thinking effort') : t('admin_ai_config.tier_reasoning_effort', 'Reasoning effort')}>
                <Select
                    value={isGpt5Pro(tier.modelId)
                        ? 'high'
                        // Unset reaches the Mistral adapter as nothing, which it sends as 'none'.
                        : stampedEfforts
                            ? clampToEfforts(tier.reasoningEffort || 'none', stampedEfforts)
                            : (tier.reasoningEffort || 'none')}
                    // With a stamped vocabulary 'none' is stored as itself: the
                    // resolver's getTierConfig defaults an unset effort to
                    // 'medium', which on Mistral is 'high', the opposite of None.
                    onChange={e => updateCustomTier(tier.id, {
                        reasoningEffort: stampedEfforts || e.target.value !== 'none' ? e.target.value : undefined,
                    })}
                    disabled={isGpt5Pro(tier.modelId)}
                    wrapperClassName="w-full"
                >
                    <CustomEffortOptions tier={tier} stampedEfforts={stampedEfforts} />
                </Select>
            </Field>
            {isGpt5(tier.modelId) && (
                <Field label={t('admin_ai_config.tier_verbosity', 'Verbosity')}>
                    <Select
                        value={tier.verbosity || 'medium'}
                        onChange={e => updateCustomTier(tier.id, { verbosity: e.target.value })}
                        wrapperClassName="w-full"
                    >
                        <option value="low">{t('admin_ai_config.tier_verb_low', 'Low: concise')}</option>
                        <option value="medium">{t('admin_ai_config.tier_verb_medium_custom', 'Medium: balanced')}</option>
                        <option value="high">{t('admin_ai_config.tier_verb_high', 'High: detailed')}</option>
                    </Select>
                </Field>
            )}
        </>
    );
}

/** Which task types the tier is offered for, as toggle chips. */
function TaskTypeChips({ tier, toggleCustomTaskType }: Pick<CustomTierSettingsProps, 'tier' | 'toggleCustomTaskType'>) {
    const { t } = useTranslation();
    const taskTypes = new Set(tier.allowedTaskTypes || []);
    const label = t('admin_ai_config.custom_available_for', 'Available for');
    return (
        <Field label={label}>
            <div role="group" aria-label={label} className="flex flex-wrap gap-2">
                {TASK_TYPES.map(tt => (
                    <FilterChip
                        key={tt.key}
                        label={tt.label}
                        selected={taskTypes.has(tt.key)}
                        onChange={() => toggleCustomTaskType(tier.id, tt.key)}
                    />
                ))}
            </div>
        </Field>
    );
}

export default function CustomTierSettings({ tier, stampedEfforts, speedOptions, modelMax, reasoningCapable, updateCustomTier, toggleCustomTaskType }: CustomTierSettingsProps) {
    const { t } = useTranslation();
    const adaptiveOnly = isClaudeAdaptiveOnly(tier.modelId);
    return (
        <div className="flex flex-col gap-3">
            <TaskTypeChips tier={tier} toggleCustomTaskType={toggleCustomTaskType} />
            <FieldGrid>
                <MaxTokensField
                    value={tier.maxTokens}
                    defaultValue={CUSTOM_TIER_DEFAULTS.maxTokens}
                    modelMax={modelMax}
                    onChange={n => updateCustomTier(tier.id, { maxTokens: n })}
                />
                <Field label={t('admin_ai_config.tier_temperature', 'Temperature')}>
                    <TextField
                        type="number"
                        value={tier.temperature !== undefined ? tier.temperature : CUSTOM_TIER_DEFAULTS.temperature}
                        onChange={e => updateCustomTier(tier.id, { temperature: parseFloat(e.target.value) || CUSTOM_TIER_DEFAULTS.temperature })}
                        min={0} max={2} step={0.1}
                        className="w-full"
                    />
                </Field>
                {reasoningCapable(tier.modelId) && <CustomReasoningFields tier={tier} stampedEfforts={stampedEfforts} updateCustomTier={updateCustomTier} />}
                <SpeedField
                    options={speedOptions}
                    value={tier.serviceTier}
                    onChange={value => updateCustomTier(tier.id, { serviceTier: value })}
                />
                {/* Claude thinking mode + budget (Sonnet/Opus 4.6 only: the adaptive-only family has no manual budget). */}
                {isClaudeReasoning(tier.modelId) && !adaptiveOnly && (
                    <TierThinkingFields
                        budgetTokens={tier.budgetTokens}
                        adaptiveHint={t('admin_ai_config.tier_adaptive_hint', 'Claude decides depth from Effort. Shares Max Tokens with output.')}
                        extendedHint={t('admin_ai_config.tier_extended_hint', 'Fixed thinking budget. Output is guaranteed (max tokens − budget).')}
                        onAdaptive={() => updateCustomTier(tier.id, { budgetTokens: undefined })}
                        onExtended={() => updateCustomTier(tier.id, { budgetTokens: tier.budgetTokens || 10000 })}
                        onBudget={v => updateCustomTier(tier.id, { budgetTokens: v })}
                    />
                )}
            </FieldGrid>
            {adaptiveOnly && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_ai_config.tier_adaptive_only', '{model} uses adaptive thinking only: the Effort dropdown controls how deep the model thinks. Manual thinking budgets and the temperature setting are not supported.', { model: getModelMeta(tier.modelId)?.name || t('admin_ai_config.tier_this_model', 'This model') })}
                </p>
            )}
        </div>
    );
}
