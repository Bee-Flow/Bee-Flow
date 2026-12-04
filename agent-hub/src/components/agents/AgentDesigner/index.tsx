import AgentListSidebar from "./AgentListSidebar";
import type { DesignerAgent, DesignerUser } from "./AgentListSidebar";
import { CAPABILITIES } from "./constants";
import { DesignerEmptyState, DesignerSectionNav, KnowledgeSection } from "./DesignerPanels";

// Extracted hooks
import useAgentApiJs from "./hooks/useAgentApi";
import useAgentChat from "./hooks/useAgentChat";
import useAgentState from "./hooks/useAgentState";
import useCapabilities from "./hooks/useCapabilities";
import useDesignerEffects from "./hooks/useDesignerEffects";
import PublishMenu from "./PublishMenu";
import { BehaviorSection as BehaviorSectionJs } from "./sections/BehaviorSection";
import { IdentitySection as IdentitySectionJs } from "./sections/IdentitySection";
import { ShareSection } from "./sections/ShareSection";
import { ToolsSection as ToolsSectionJs } from "./sections/ToolsSection";
import { useDesignerIntegrationAccess, type DesignerIntegrationAccess } from "./useDesignerIntegrationAccess";
import type { DesignerSectionProps } from "./sections/sectionProps";
import { useTranslation } from '@/hooks/useTranslation';
import { API_BASE, authFetch } from "@/utils/helpers";
import { CHIP_ERROR } from '@/components/shared/adminUi';
import SectionHeader from '@/components/shared/SectionHeader';
import { buildsAgents } from '@/utils/agentRights';
import { isImageAvatar, resolveAvatarSrc } from '@/utils/agentAvatar';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';

/** The designer's state (hooks/useAgentState.ts). */
type DesignerState = ReturnType<typeof useAgentState>;

const useAgentApi = useAgentApiJs;

/** The API hook (hooks/useAgentApi.ts), as the designer calls it. */
type DesignerApi = ReturnType<typeof useAgentApi>;

/** The state bag plus the helpers the three sections read next to it. */
type SharedProps = DesignerSectionProps;
const IdentitySection = IdentitySectionJs;
const ToolsSection = ToolsSectionJs;
const BehaviorSection = BehaviorSectionJs;

/** An agent editor reads, but may not change, someone else's unpublished agent. */
function isReadonlyFor(selectedAgent: DesignerAgent | null, user: DesignerUser | null, isCreating: boolean) {
  const isAgentEditor = user?.orgRole === 'agent_editor';
  const isOwner = selectedAgent?.owner_id === user?.id;
  return Boolean(selectedAgent && isAgentEditor && !isOwner && !selectedAgent?.is_published && !isCreating);
}

export interface AgentDesignerProps {
  /** Accepted for the callers that still pass it; the designer has no back button. */
  onBack?: (() => void) | null;
  systemMode?: boolean;
  hasPermission?: (perm: string) => boolean;
  initialAgentId?: string | null;
  user?: DesignerUser | null;
  onClose?: (() => void) | null;
  /** The admin dashboard's chosen organisation: the list and the categories are asked for it only. */
  orgId?: string | null;
  /** The list spans organisations: show each agent's organisation. */
  showOrgNames?: boolean;
  /**
   * Inside a page whose frame already names it (the admin dashboard): the agent
   * list draws no title of its own, and the open agent's header keeps only its
   * actions (publish, save), not a second heading.
   */
  embedded?: boolean;
}

const AgentDesigner = ({
  systemMode = false,
  hasPermission = () => true,
  initialAgentId = null,
  user = null,
  onClose = null,
  orgId = null,
  showOrgNames = false,
  embedded,
}: AgentDesignerProps) => {
  const { t } = useTranslation();
  // All state from hooks
  const state = useAgentState();
  const { selectedAgent, isCreating } = state;

  // API operations
  const api = useAgentApi(state, { systemMode, initialAgentId, orgId });

  // Chat (its hooks keep running for the sections that read the state it fills)
  useAgentChat(state);

  // Capabilities
  const { checkCapability, toggleCapability } = useCapabilities(state);

  useDesignerEffects(state);

  const isReadonly = isReadonlyFor(selectedAgent, user, isCreating);
  // In the admin dashboard the Integrations section follows the agent's organisation, not the admin's own access.
  const agentOrgId = typeof selectedAgent?.organization_id === 'string' ? selectedAgent.organization_id : null;
  const integrationAccess = useDesignerIntegrationAccess({ systemMode, agentOrgId });

  const sharedProps = {
    ...state,
    authFetch,
    API_BASE,
    CAPABILITIES,
    checkCapability,
    toggleCapability,
    isReadonly,
    adminOrgId: systemMode ? null : orgId,
  };
  return (
    <div className="h-full flex flex-col bg-[var(--ui-bg-surface)]">
      {/* Title bar — only rendered when inline (onClose provided) */}
      {onClose && (
        <div className="flex flex-shrink-0 items-center border-b border-[var(--ui-border)] px-5 py-3">
          <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('agent_studio.agent_designer_agent_designer', 'Agent Designer')}</span>
        </div>
      )}
      {/* Main Content */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* 1. Agent List Sidebar */}
        <AgentListSidebar
          agents={state.agents}
          selectedAgentId={selectedAgent?.id}
          loading={state.loading}
          systemMode={systemMode}
          showOrgNames={showOrgNames}
          showTitle={!embedded}
          canManage={buildsAgents(hasPermission)}
          user={user}
          onSelect={api.selectAgent}
          onCreate={api.createNewAgent}
          onDuplicate={api.duplicateAgent}
          onDelete={api.deleteAgent}
        />

        {/* 2. Main Workspace (Split View) */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          {selectedAgent || isCreating ? (
            <AgentWorkspace state={state} api={api} systemMode={systemMode} isReadonly={isReadonly} sharedProps={sharedProps} integrationAccess={integrationAccess} actionsOnly={embedded} />
          ) : (
            <DesignerEmptyState systemMode={systemMode} onCreate={api.createNewAgent} />
          )}
        </div>
      </div>
      {api.confirmDialog}
    </div>
  );
};

/** Save, or the reason there is nothing to save. */
function SaveControls({ isReadonly, saving, canSave, onSave }: { isReadonly: boolean; saving: boolean; canSave: boolean; onSave: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      {isReadonly && (
        <span className={CHIP_ERROR}>{t('agent_studio.agent_designer_read_only_unpublished', 'Read-only (Unpublished)')}</span>
      )}
      <Button variant="primary" size="sm" onClick={onSave} busy={saving} disabled={!canSave || isReadonly}>
        {saving ? t('agent_designer.saving', 'Saving…') : t('agent_designer.save_changes', 'Save changes')}
      </Button>
    </div>
  );
}

/** Publish (for an organisation's agent) and Save: the actions of the open agent. */
function WorkspaceActions({ state, api, systemMode, isReadonly }: { state: DesignerState; api: DesignerApi; systemMode: boolean; isReadonly: boolean }) {
  return (
    <div className="flex items-center gap-2">
      {!systemMode && state.selectedAgent && (
        <PublishMenu
          isReadonly={isReadonly}
          isPublished={state.isPublished}
          sharedGroups={state.sharedGroups}
          setSharedGroups={state.setSharedGroups}
          orgGroups={state.orgGroups}
          showPublishMenu={state.showPublishMenu}
          setShowPublishMenu={state.setShowPublishMenu}
          publishError={state.publishError}
          setPublishError={state.setPublishError}
          setPublishState={api.setPublishState}
          togglePublish={api.togglePublish}
        />
      )}
      <SaveControls isReadonly={isReadonly} saving={state.saving} canSave={!!state.name.trim()} onSave={api.saveAgent} />
    </div>
  );
}

/**
 * Which agent the actions are about, on the left of the action row: its avatar
 * and name as they stand in the form (no heading: the page frame names the page).
 */
function OpenAgentLabel({ avatar, name, isCreating }: { avatar: string; name: string; isCreating: boolean }) {
  const { t } = useTranslation();
  const label = name.trim() || (isCreating ? t('agent_studio.agent_designer_create_new_agent', 'Create new agent') : '');
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] text-base">
        {isImageAvatar(avatar) ? <img src={resolveAvatarSrc(avatar)} alt="" className="size-full object-cover" /> : avatar}
      </span>
      <span className={cx('min-w-0 truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={label || undefined}>{label}</span>
    </div>
  );
}

/** The open agent: its header (publish, save) and the section it is on. */
function AgentWorkspace({ state, api, systemMode, isReadonly, sharedProps, integrationAccess, actionsOnly = false }: {
  state: DesignerState;
  api: DesignerApi;
  systemMode: boolean;
  isReadonly: boolean;
  sharedProps: SharedProps;
  integrationAccess: DesignerIntegrationAccess;
  /** The page frame names the page: the header holds only the actions. */
  actionsOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { selectedAgent, isCreating } = state;
  const { activeSection, setActiveSection } = state;
  const actions = <WorkspaceActions state={state} api={api} systemMode={systemMode} isReadonly={isReadonly} />;
  return (
    <div className="flex-1 flex w-full min-w-0">
      {/* Configuration Area */}
      <div className="flex-1 flex flex-col min-w-0 xl:min-w-[600px]">
        {/* Header */}
        {actionsOnly ? (
          <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ui-border)] px-6 py-2" data-testid="agent-workspace-actions">
            <OpenAgentLabel avatar={state.avatar} name={state.name} isCreating={isCreating} />
            {actions}
          </div>
        ) : (
          <div className="border-b border-[var(--ui-border)] px-6 py-4">
            <SectionHeader
              title={isCreating ? t('agent_studio.agent_designer_create_new_agent', 'Create new agent') : t('agent_designer.edit_agent', 'Edit agent')}
              description={t('agent_studio.agent_designer_configure_identity_logic_and', 'Configure identity, logic, and safeguards.')}
              status={actions}
            />
          </div>
        )}

        {/* Config Content (Sidebar + Main) */}
        <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
          <DesignerSectionNav integrationStatus={state.integrationStatus} access={integrationAccess} activeSection={activeSection} setActiveSection={setActiveSection} />

          {/* Section Content */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
            <div>
              {activeSection === "knowledge" && (
                <KnowledgeSection
                  agentId={selectedAgent?.id || null}
                  apiBase={API_BASE}
                  strictKnowledge={state.strictKnowledge}
                  setStrictKnowledge={state.setStrictKnowledge}
                  includeSourceReferences={state.includeSourceReferences}
                  setIncludeSourceReferences={state.setIncludeSourceReferences}
                  knowledgeBaseIds={state.knowledgeBaseIds}
                  setKnowledgeBaseIds={state.setKnowledgeBaseIds}
                />
              )}
              {activeSection === "identity" && <IdentitySection {...sharedProps} />}
              {activeSection === "tools" && <ToolsSection {...sharedProps} access={integrationAccess} />}
              {activeSection === "behavior" && <BehaviorSection {...sharedProps} />}
              {activeSection === "share" && <ShareSection {...sharedProps} />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AgentDesigner;
