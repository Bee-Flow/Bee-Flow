// The project switcher next to a project's name in its header: one click to
// another project, without the round trip over the Projects list. It lists my
// other projects, the most recently changed first, and ends with the list
// itself.

import { ChevronsUpDown, FolderOpen, LayoutGrid } from 'lucide-react';
import { useMemo } from 'react';
import { useProjectsQuery, type Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Menu } from '@/ui/Menu';

/** At most this many projects in the menu; the rest are one click further, on the Projects list. */
export const SWITCHER_LIMIT = 10;

const stamp = (p: Project) => {
    const n = Date.parse(p.updatedAt || p.createdAt || '');
    return Number.isNaN(n) ? 0 : n;
};

/** My other open projects, newest first, at most SWITCHER_LIMIT. */
export function switchTargets(projects: readonly Project[] | undefined, currentId: string): Project[] {
    return (projects || [])
        .filter((p) => p.id !== currentId && !p.archivedAt)
        .sort((a, b) => stamp(b) - stamp(a))
        .slice(0, SWITCHER_LIMIT);
}

export default function ProjectSwitcher({ projectId, onSwitch, onAll }: { projectId: string; onSwitch: (projectId: string) => void; onAll: () => void }) {
    const { t } = useTranslation();
    // The hub already holds this list; the switcher reads it from the cache.
    const projects = useProjectsQuery('workspace');
    const targets = useMemo(() => switchTargets(projects.data, projectId), [projects.data, projectId]);
    if (targets.length === 0) return null;
    const untitled = t('project_home.untitled', 'Untitled');
    return (
        <Menu
            icon={ChevronsUpDown}
            label={t('project_reach.switch.label', 'Switch project')}
            items={[
                ...targets.map((p) => ({ id: `project-${p.id}`, label: p.name || untitled, icon: FolderOpen, onSelect: () => onSwitch(p.id) })),
                { id: 'all', label: t('project_reach.switch.all', 'All projects'), icon: LayoutGrid, onSelect: onAll },
            ]}
        />
    );
}
