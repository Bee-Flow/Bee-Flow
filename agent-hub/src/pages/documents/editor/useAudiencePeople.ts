// Who the owner shared a document with, by name and role, for the Share dialog
// behind the home chip. Reads what the sharing dialog reads (the same cache
// entries, so a save there shows here), and only for a document shared with
// some people or groups: "private" and "the whole organisation" need no names.

import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import type { SharePerson } from '@/ui/ShareDialog';
import { docKeys } from '../documentQueries';
import { documentRequest } from '../documentsApi';
import type { SharingDirectory } from '../library/SharingRecipients';
import { isNotebookRow } from '../library/useLibrary';

interface Sharing { sharedGroups?: string[]; sharedUserIds?: string[]; access?: 'view' | 'edit' }

/**
 * The people and groups a document is shared with, the owner (the reader) first. Undefined when there is
 * nothing to look up; empty while the names load, so the dialog never counts people it cannot name yet.
 */
export function useAudiencePeople(
    doc: { id: string; docType: string; userId: string; name: string; sharing?: { audience?: string } },
    me: { id: string | null; name?: string },
    enabled: boolean,
): SharePerson[] | undefined {
    const { t } = useTranslation();
    const restricted = doc.sharing?.audience === 'restricted';
    const base = `${isNotebookRow(doc) ? '/notebooks' : ''}/${encodeURIComponent(doc.id)}/sharing`;
    const on = enabled && restricted;
    const sharing = useQuery({ queryKey: [...docKeys.all, 'sharing', doc.docType, doc.id], enabled: on, queryFn: async () => (await documentRequest(base) as { sharing: Sharing }).sharing });
    const directory = useQuery({ queryKey: [...docKeys.all, 'sharing-directory', doc.docType, doc.id], enabled: on, queryFn: () => documentRequest(`${base}/principals`) as Promise<SharingDirectory> });
    if (!restricted) return undefined;
    if (!sharing.data || !directory.data) return [];
    const role = sharing.data.access === 'edit' ? 'editor' : 'viewer';
    const named = (list: SharingDirectory['users'] | undefined, id: string) => list?.find((p) => p.id === id)?.name || t('documents.sharing.unavailable', 'Unavailable ({id})', { id });
    return [
        { id: me.id || 'me', name: me.name || t('project_content.you', 'You'), role: 'owner', isYou: true },
        ...(sharing.data.sharedUserIds || []).map((id): SharePerson => ({ id: `user:${id}`, name: named(directory.data.users, id), role })),
        ...(sharing.data.sharedGroups || []).map((id): SharePerson => ({ id: `group:${id}`, name: named(directory.data.groups, id), role, group: true })),
    ];
}
