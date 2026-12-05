import { Link2 } from 'lucide-react';
import { INTEGRATION_CATALOG } from '../integrations';
import { DESIGNER_AVAILABILITY, filterAvailableIntegrations } from '../integrationAvailability';
import ConnectionPolicyPicker from '@/components/shared/ConnectionPolicyPicker';
import SectionHeader from '@/components/shared/SectionHeader';
import { useId } from 'react';
import { SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import { EmptyState } from '@/ui/EmptyState';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SwitchSetting } from './SwitchSetting';
import { useTranslation } from '@/hooks/useTranslation';
import type { DesignerSectionProps } from './sectionProps';

type CatalogItem = (typeof INTEGRATION_CATALOG)[number];

export type ToolsSectionProps = DesignerSectionProps;

const TILE = 'flex items-center gap-3 rounded-[var(--ui-radius-lg)] border px-3 py-2.5 transition-colors';
const TILE_ON = `${TILE} cursor-pointer border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-subtle)]`;
const TILE_OFF = `${TILE} cursor-pointer border-dashed border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-subtle)]`;
const TILE_LOCKED = `${TILE} cursor-not-allowed border-dashed border-[var(--ui-border-strong)] opacity-50`;

/**
 * One integration: the whole tile is the switch's <label>, so a click anywhere on it
 * toggles it once, as does the switch. `locked`: the master switch is off.
 */
function IntegrationTile({ item, selected, locked, onToggle }: {
  item: CatalogItem; selected: boolean; locked: boolean; onToggle: () => void;
}) {
  const switchId = `agent-integration-${useId()}`;
  const toggle = () => { if (!locked) onToggle(); };
  // The kit's Switch passes extra attributes through to its button; the id ties the tile's <label> to it.
  const switchAttrs = { id: switchId };
  return (
    <label htmlFor={switchId} className={locked ? TILE_LOCKED : selected ? TILE_ON : TILE_OFF}>
      <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] ${selected ? '' : 'opacity-50'}`}>
        {item.iconSvg}
      </span>
      <span className={`min-w-0 flex-1 ${selected ? '' : 'opacity-60'}`}>
        <span className={cx('block truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{item.label}</span>
        <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{item.description}</span>
      </span>
      <Switch {...switchAttrs} checked={selected} onChange={toggle} label={item.label} disabled={locked} />
    </label>
  );
}

/** Nothing to attach: where integrations come from. */
function NoIntegrations() {
  const { t } = useTranslation();
  return (
    <div className="rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)]">
      <EmptyState
        icon={Link2}
        title={t('agent_studio.tools_no_integrations_available', 'No integrations available')}
        message={t('agent_designer.tools_none_user', 'Connect an account or add an API key in your Settings to use integrations here.')}
      />
    </div>
  );
}

/** The switch above the list: off, the agent uses no integration and no web search at all. */
function MasterSwitch({ on, onChange, readOnly }: { on: boolean; onChange: (on: boolean) => void; readOnly?: boolean }) {
  const { t } = useTranslation();
  return (
    <SettingsList>
      <SwitchSetting
        checked={on}
        onChange={onChange}
        disabled={readOnly}
        label={t('agent_designer.tools_master', 'Integrations and web search')}
        hint={on
          ? t('agent_designer.tools_master_on', 'The agent may use the integrations switched on below.')
          : t('agent_designer.tools_master_off', 'Off: the agent uses no integration and no web search, whatever is switched on below.')}
      />
    </SettingsList>
  );
}

export const ToolsSection = (props: ToolsSectionProps) => {
  const { selectedAgent, enabledIntegrations, setEnabledIntegrations, integrationStatus, disableExternalTools, setDisableExternalTools, isReadonly } = props;
  const { t } = useTranslation();
  const available = filterAvailableIntegrations(INTEGRATION_CATALOG, integrationStatus, DESIGNER_AVAILABILITY);
  // null = all enabled by default
  const isSelected = (id: string) => !enabledIntegrations || enabledIntegrations.includes(id);
  const toggleIntegration = (id: string) => {
    setEnabledIntegrations(prev => {
      const currentList = prev || available.map(a => a.id);
      return currentList.includes(id) ? currentList.filter(x => x !== id) : [...currentList, id];
    });
  };
  const selectedCount = available.filter(a => isSelected(a.id)).length;
  const masterOn = !disableExternalTools;
  const locked = !masterOn || !!isReadonly;

  return (
    <div className="flex max-w-4xl flex-col gap-6 animate-fadeIn">
      <div data-tour="agent-tools">
        <SectionHeader
          title={t('agent_designer.tools_title', 'Integrations')}
          description={t('agent_studio.tools_select_which_integrations_this_agent', 'Select which integrations this agent can use. Only integrations you have access to are shown.')}
        />
      </div>

      <MasterSwitch on={masterOn} onChange={on => setDisableExternalTools(!on)} readOnly={!!isReadonly} />

      {available.length > 0 ? (
        <SettingsGroup title={t('agent_studio.tools_agent_integrations_selected_count', 'Agent Integrations ({selected_count}/{count})', { selected_count: selectedCount, count: available.length })}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {available.map(item => (
              <IntegrationTile
                key={item.id}
                item={item}
                selected={isSelected(item.id)}
                locked={locked}
                onToggle={() => toggleIntegration(item.id)}
              />
            ))}
          </div>
        </SettingsGroup>
      ) : (
        <NoIntegrations />
      )}

      {/* Connection lending (gated): owner lends a named connection for
          this agent, or recipients bring their own (default). */}
      <ConnectionPolicyPicker
        resourceType="agent"
        resourceId={selectedAgent?.id || null}
        providers={enabledIntegrations || INTEGRATION_CATALOG.map(i => i.id)}
      />
    </div>
  );
};
