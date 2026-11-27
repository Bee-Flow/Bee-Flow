import type { Project } from '@/api/queries/projects';
import { useProjectSidebarPins, useSetProjectSidebarPin } from '@/api/queries/projectSidebarPins';
import { toast } from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { pinnedPlacesOf, type PinnedPlacesData } from './PinnedPlaces';
import type { SidebarAgent } from './sidebarConversations';

interface PinnedPlacesArgs {
    t: TranslateFn;
    /** Projects are a place for this person (licence, flag): only then are pins read. */
    showProjects: boolean;
    projects: readonly Project[];
    favorites: readonly string[];
    agents: readonly SidebarAgent[];
}

export interface PinnedPlacesState extends PinnedPlacesData {
    unpinProject: (project: Project) => void;
}

/**
 * The pinned projects and favourite agents the sidebar shows, and unpinning a
 * project from its row. A refused change (the server keeps at most 20 pins)
 * is said out loud; the list rolls back by itself.
 */
export function usePinnedPlaces({ t, showProjects, projects, favorites, agents }: PinnedPlacesArgs): PinnedPlacesState {
    const pinIds = useProjectSidebarPins(showProjects);
    const setPin = useSetProjectSidebarPin();
    const data = pinnedPlacesOf(showProjects ? pinIds : [], projects, favorites, agents);
    const unpinProject = (project: Project) => {
        setPin.mutate({ projectId: project.id, pinned: false }, {
            onError: () => toast.error(t('shell.pinned_change_failed', 'Could not change what is pinned. Try again.')),
        });
    };
    return { ...data, unpinProject };
}
