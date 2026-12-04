// Who a document is shared with, and who it can be shared with: the share dialog's two questions, kept under one key
// each so the dialog and the "Shared with colleagues" label of a row read the same answer.
//   GET {base}/sharing             { sharing: { audience, sharedGroups, sharedUserIds, access?, organizationId? } }
//   GET {base}/sharing/principals  { users: [{ id, name }], groups: [{ id, name }] }
// ({base}: /notebooks/<id> for a notebook, /<id> for every other document.)
import { useQuery } from '@tanstack/react-query';
import { documentRequest } from '../documentsApi';
import { docKeys, type LibraryRow } from '../documentQueries';
import type { SharingDirectory } from './SharingRecipients';

export interface Sharing { audience: 'private' | 'organisation' | 'restricted'; sharedGroups: string[]; sharedUserIds: string[]; access?: 'view' | 'edit'; organizationId?: string | null }

type SharedRow = Pick<LibraryRow, 'id' | 'docType'>;

/** Where a document's sharing is read and written. */
export const sharingBase = (row: SharedRow): string => `${row.docType === 'notebook' ? '/notebooks' : ''}/${encodeURIComponent(row.id)}/sharing`;

export function useDocumentSharing(row: SharedRow, enabled = true) {
    return useQuery({
        queryKey: [...docKeys.all, 'sharing', row.docType, row.id],
        queryFn: async () => (await documentRequest(sharingBase(row)) as { sharing: Sharing }).sharing,
        enabled,
    });
}

export function useSharingDirectory(row: SharedRow, enabled = true) {
    return useQuery({
        queryKey: [...docKeys.all, 'sharing-directory', row.docType, row.id],
        queryFn: () => documentRequest(`${sharingBase(row)}/principals`) as Promise<SharingDirectory>,
        enabled,
    });
}

/** The names of the people and groups a document is shared with, people first; ids the directory does not know are left out. */
export function recipientNames(sharing: Sharing | undefined, directory: SharingDirectory | undefined): string[] {
    if (!sharing || !directory || sharing.audience !== 'restricted') return [];
    const nameOf = (list: SharingDirectory['users'], id: string) => list.find((p) => p.id === id)?.name;
    return [
        ...sharing.sharedUserIds.map((id) => nameOf(directory.users, id)),
        ...sharing.sharedGroups.map((id) => nameOf(directory.groups, id)),
    ].filter((name): name is string => !!name);
}
