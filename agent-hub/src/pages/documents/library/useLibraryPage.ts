// The state behind the library page: the filters, the list they give, the folders, the actions, what is selected, and
// what went wrong. LibraryPageState is what the page's parts are handed.

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import useTranslation, { readingLocale } from '@/hooks/useTranslation';
import { isOrgAdminRole, isPlatformAdmin } from '@/utils/adminAccess';
import { messageOf } from '@/utils/caughtError';
import { docKeys, useFolders, useLibrary, useSessionUser } from '../documentQueries';
import { PAGE_SIZE, useLibraryActions, useLibraryFilters } from './useLibrary';

/** Whether the signed-in user administers the organisation (the server's org_admin permission). */
function isOrgAdminUser(user: unknown): boolean {
    if (!user || typeof user !== 'object') return false;
    const u = user as { isAdmin?: boolean | null; role?: string | null; orgRole?: string | null; permissions?: unknown };
    const perms = Array.isArray(u.permissions) ? u.permissions : [];
    return isPlatformAdmin(u) || isOrgAdminRole(u.orgRole) || perms.includes('org_admin') || perms.includes('all');
}

/** The folder in the address may be gone meanwhile (deleted here or in another tab): the address lets go of it. */
function useGoneFolder(f: ReturnType<typeof useLibraryFilters>, folders: ReturnType<typeof useFolders>): void {
    const gone = !!f.folderId && !!folders.data && !folders.isFetching && !folders.data.some((x) => x.id === f.folderId);
    const leaveFolder = useEffectEvent(() => f.setPlace({ folderId: undefined }, { replace: true }));
    useEffect(() => { if (gone) leaveFolder(); }, [gone]);
}

export function useLibraryPage(user: unknown, onList = true) {
    const { t, locale: preferred, strings } = useTranslation();
    // Templates follow the language on screen, not the stored preference.
    const locale = readingLocale(preferred, strings, ['documents.new.title']);
    const f = useLibraryFilters(onList);
    // The Documents tab reads its own list (overview/useOverviewData); this one is the Templates tab's.
    const list = useLibrary(f.filters, f.kind !== 'document');
    const folders = useFolders();
    const actions = useLibraryActions();
    const me = useSessionUser(true);
    const [selection, setSelection] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);
    const fail = (e: unknown) => setError(projectErrorText(t, e) || messageOf(e, t('documents.library.action_failed', 'That did not work. Please try again.')));
    const [prevFilters, setPrevFilters] = useState(f.filters);
    if (prevFilters !== f.filters) {
        setPrevFilters(f.filters);
        setSelection([]);
    }
    // A page that emptied (its last row archived, moved or deleted) steps back
    // to the last page that still has rows, rather than saying the library is empty.
    const settled = list.data && !list.isPlaceholderData ? list.data : null;
    if (settled && !settled.documents.length && f.offset > 0) {
        const last = Math.max(0, Math.floor((settled.total - 1) / PAGE_SIZE) * PAGE_SIZE);
        if (last < f.offset) f.setOffset(last);
    }
    useGoneFolder(f, folders);
    // The assistant made or changed a document in a chat: the list may be stale.
    const qc = useQueryClient();
    useEffect(() => {
        const refresh = () => { qc.invalidateQueries({ queryKey: docKeys.all }); };
        window.addEventListener('beeflow:document-updated', refresh);
        return () => window.removeEventListener('beeflow:document-updated', refresh);
    }, [qc]);
    // Whether this reader may have notebooks: the server answers with the list.
    const notebooks = list.data?.notebooks === true;
    const spreadsheets = list.data?.spreadsheets === true;
    return { t, locale, orgAdmin: isOrgAdminUser(user), f, list, folders, actions, me, selection, setSelection, error, setError, fail, notebooks, spreadsheets, refresh: () => qc.invalidateQueries({ queryKey: docKeys.all }) };
}

export type LibraryPageState = ReturnType<typeof useLibraryPage>;
