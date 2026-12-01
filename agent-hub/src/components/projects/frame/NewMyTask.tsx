// "New task" on My tasks: a task lives in a project, so with more than one project to choose from the button asks
// which. A project chosen in the filter is the answer already.

import { Plus } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';

export default function NewMyTask({ projects, onNew }: {
    /** The projects I may add a task to. */
    projects: Project[];
    onNew: (project: Project) => void;
}) {
    const { t } = useTranslation();
    const label = t('project_tasks.new', 'New task');
    if (projects.length === 0) return null;
    if (projects.length === 1) return <Button variant="primary" size="sm" icon={Plus} onClick={() => onNew(projects[0])} data-testid="my-tasks-new">{label}</Button>;
    const group = t('project_flow.my_tasks.new_in', 'In which project?');
    return <Menu label={label} icon={Plus} button={{ variant: 'primary', size: 'sm' }} items={projects.map((p) => ({ id: p.id, label: p.name, group, onSelect: () => onNew(p) }))} />;
}
