import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ModelPickerSource } from './modelPicker.types';
import type { CustomTier } from './tierTypes';
import type { CustomTiersState } from './useCustomTiers';
import { getModelDisplayName } from '@/api/modelMeta';
import SearchableModelSelect from '../../shared/SearchableModelSelect';
import { FieldGrid, SettingRow } from '@/components/shared/SettingsList';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import SpeedField from './SpeedField';

interface CustomTierEuRowProps extends ModelPickerSource {
    tier: CustomTier;
    updateCustomTier: CustomTiersState['updateCustomTier'];
}

export default function CustomTierEuRow({
    tier, chatModels, byProvider, hiddenModelIds, toggleHiddenModel, updateCustomTier,
}: CustomTierEuRowProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const selectedModel = chatModels.find(m => m.id === tier.euModelId);
    const speedOptions = selectedModel?.serviceTiers;
    const hasSettings = !!(speedOptions?.length || tier.euServiceTier);
    const displayName = selectedModel ? getModelDisplayName(selectedModel) : null;
    const label = selectedModel
        ? (displayName !== selectedModel.id ? displayName : selectedModel.id)
        : t('admin_ai_config.tier_not_configured', 'Not configured');
    return (
        <SettingRow
            icon={tier.icon ? <span className="text-sm leading-none">{tier.icon}</span> : null}
            label={(
                <>
                    {tier.label}{' '}
                    <Tag className="align-middle font-normal" label={t('admin_ai_config.tier_eu_custom_badge', 'custom')} />
                </>
            )}
            hint={tier.description || t('admin_ai_config.tier_eu_custom_tier', 'Custom tier')}
            expanded={expanded && hasSettings ? (
                <FieldGrid>
                    <SpeedField
                        options={speedOptions}
                        value={tier.euServiceTier}
                        onChange={value => updateCustomTier(tier.id, { euServiceTier: value })}
                    />
                </FieldGrid>
            ) : undefined}
        >
            <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                    <SearchableModelSelect
                        value={tier.euModelId || ''}
                        label={label}
                        groups={byProvider}
                        onChange={({ modelId }) => updateCustomTier(tier.id, { euModelId: modelId })}
                        hiddenIds={hiddenModelIds}
                        onToggleHidden={toggleHiddenModel}
                    />
                </div>
                {hasSettings && (
                    <IconButton
                        icon={expanded ? ChevronUp : ChevronDown}
                        onClick={() => setExpanded(!expanded)}
                        aria-expanded={expanded}
                        label={t('admin_ai_config.tier_settings_toggle', 'Settings for {name}', { name: tier.label || tier.id })}
                    />
                )}
            </div>
        </SettingRow>
    );
}
