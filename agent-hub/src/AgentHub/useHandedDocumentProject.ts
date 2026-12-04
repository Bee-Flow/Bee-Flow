// "Edit" on a Bee Flow document of a project (components/chat/documentHandoff.ts): the new chat it opens is a chat
// of that project, so the hub takes the project as the chat context, after the new chat has cleared the old one.
import { useEffect, useEffectEvent } from 'react';
import { onDocumentHandoffProject } from '@/components/chat/documentHandoff';

export default function useHandedDocumentProject(adopt: (projectId: string) => void): void {
    const take = useEffectEvent(adopt);
    useEffect(() => onDocumentHandoffProject((projectId) => take(projectId)), []);
}
