import type { StudioRoute } from './AgentHub/studioRouteProps';
import type { HubUser } from './AgentHub/useAgentHubData';
import type { ProjectsRoute } from './AgentHub/ProjectsView';

export interface AgentHubProps {
    onNavigate: (page: string, options?: { replace?: boolean }) => void;
    currentPage: string;
    initialAgentId?: string | null;
    initialConversationId?: string | null;
    initialDirectConvId?: string | null;
    showSettings?: boolean;
    showAgentDesigner?: boolean;
    initialDesignerAgentId?: string | null;
    showAgentWizard?: boolean;
    showStudio?: boolean;
    studioRoute?: StudioRoute;
    initialCoworkId?: string | null;
    initialDocumentId?: string | null;
    /** The meeting /app/meetings/<id> opens. */
    initialMeetingId?: string | null;
    formViewToken?: string | null;
    /** The admin dashboard's address under /app/admin (page key 'admin'). */
    adminPath?: { seg1?: string; seg2?: string; seg3?: string } | null;
    showProjects?: boolean;
    showSkillsPanel?: boolean;
    user: HubUser | null;
    onUpdateUser?: (patch: Partial<HubUser>) => void;
    onLogout?: () => void;
    onCloseSettings?: () => void;
    onCloseAgentDesigner?: () => void;
    onCloseAgentWizard?: () => void;
    onCloseStudio?: () => void;
    initialProjectRoute?: ProjectsRoute | null;
    onProjectRouteChange?: (projectId: string | null, tab?: string | null, sub?: string | null) => void;
    onCloseProjects?: () => void;
    onCloseSkillsPanel?: () => void;
}
