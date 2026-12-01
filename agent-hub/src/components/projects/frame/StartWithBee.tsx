import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useProjectChatsQuery } from '@/api/queries/projectChats';
import { useMyProjectChatsQuery, useProjectThreadsQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { canEditProject } from '../workspace/types';

const NEW_FOR_MS = 30 * 24 * 60 * 60 * 1000;

export default function StartWithBee({ project, role, onStart }: { project: Project; role: ProjectRole; onStart: () => void }) {
    const { t } = useTranslation();
    const [openedAt] = useState(() => Date.now());
    const eligible = project.kind !== 'solution' && !project.archivedAt && canEditProject(role)
        && openedAt - Date.parse(project.createdAt || '') < NEW_FOR_MS;
    const chats = useProjectChatsQuery(project.id, { enabled: eligible });
    const projectId = eligible ? project.id : null;
    const threads = useProjectThreadsQuery(projectId);
    const mine = useMyProjectChatsQuery(projectId);
    if (!eligible || !chats.data || !threads.data || !mine.data) return null;
    if (chats.data.chats.length || threads.data.length || mine.data.length) return null;
    return (
        <Button className="self-start" variant="secondary" size="sm" icon={Sparkles} onClick={onStart}>
            {t('project_frame.overview.plan_with_bee', 'Discuss your approach with Bee')}
        </Button>
    );
}
