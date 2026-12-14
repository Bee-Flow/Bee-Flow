import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type useAutomationApi from '../../hooks/useAutomationApi';
import { useLibraryRows } from './useLibraryRows';
import { useTranslation } from '@/hooks/useTranslation';
import { toast } from '../shared/Toast';
import type { AutomationFolder, AutomationListRow } from './useAutomationLibrary';

/** What a failed request said, for a toast the user can act on. */
const failureText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Options {
    automationApi: ReturnType<typeof useAutomationApi>;
    automations: AutomationListRow[];
    setAutomations: Dispatch<SetStateAction<AutomationListRow[]>>;
    fetchAutomations: () => Promise<void>;
}

/**
 * The sidebar's folders: the nested tree (each folder with a `parentId`) and
 * every action on it. Each action is a call plus the refetch that keeps the list
 * true. The sidebar owns the naming input and the removal confirmation, so
 * nothing here reaches for window.prompt/confirm; failures land in the same
 * toast host as every other error in the view.
 */
export default function useAutomationFolders({ automationApi, automations, setAutomations, fetchAutomations }: Options) {
    const { t } = useTranslation();
    const { rows: folders, failed: foldersLoadFailed, refresh: fetchFolders } =
        useLibraryRows<AutomationFolder>('folders', automationApi.listFolders);

    const createFolder = useCallback(async (name: string, parentId: string | null = null) => {
        if (!name || !name.trim()) return;
        try {
            await automationApi.createFolder(parentId ? { name: name.trim(), parentId } : { name: name.trim() });
            await fetchFolders();
        } catch (err) {
            toast.error(t('automation_library.create_folder_failed', 'Could not create the folder. {message}', { message: failureText(err) }));
        }
    }, [automationApi, fetchFolders, t]);

    const renameFolder = useCallback(async (id: string, name: string) => {
        try {
            await automationApi.updateFolder(id, { name });
            await fetchFolders();
        } catch (err) {
            toast.error(t('automation_library.rename_folder_failed', 'Could not rename the folder. {message}', { message: failureText(err) }));
            await fetchFolders();
        }
    }, [automationApi, fetchFolders, t]);

    // The server refuses a loop, a tree that is too deep and a name taken in the
    // new parent, in words; they are shown as they come.
    const moveFolder = useCallback(async (id: string, parentId: string | null) => {
        const current = folders.find(f => f.id === id);
        if (!current || (current.parentId || null) === (parentId || null)) return;
        try {
            await automationApi.updateFolder(id, { parentId });
        } catch (err) {
            toast.error(t('automation_library.move_folder_failed', 'Could not move the folder. {message}', { message: failureText(err) }));
        }
        await fetchFolders();
    }, [automationApi, folders, fetchFolders, t]);

    const deleteFolder = useCallback(async (folder: AutomationFolder) => {
        try {
            const r = await automationApi.deleteFolder<{ detached?: number }>(folder.id);
            await Promise.all([fetchFolders(), fetchAutomations()]);
            if (r?.detached) {
                toast.success(r.detached === 1
                    ? t('automation_library.detached_one', 'Folder removed. One automation moved back to the top level.')
                    : t('automation_library.detached_many', 'Folder removed. {count} automations moved back to the top level.', { count: r.detached }));
            }
        } catch (err) {
            toast.error(t('automation_library.remove_folder_failed', 'Could not remove the folder. {message}', { message: failureText(err) }));
        }
    }, [automationApi, fetchFolders, fetchAutomations, t]);

    const moveToFolder = useCallback(async (automationId: string, folderId: string | null) => {
        const current = automations.find(a => a.id === automationId);
        if (!current || (current.folderId || null) === (folderId || null)) return;
        // Optimistic: the row jumps immediately, then the server confirms.
        setAutomations(list => list.map(a => (a.id === automationId ? { ...a, folderId: folderId || null } : a)));
        try {
            await automationApi.moveAutomationToFolder(automationId, folderId);
            await fetchFolders();
        } catch (err) {
            // Restore immediately, even when a follow-up read also fails.
            setAutomations(list => list.map(a => a.id === automationId && (a.folderId || null) === (folderId || null)
                ? { ...a, folderId: current.folderId || null } : a));
            toast.error(t('automation_library.move_failed', 'Could not move the automation. {message}', { message: failureText(err) }));
            await fetchAutomations();
        }
    }, [automationApi, automations, setAutomations, fetchFolders, fetchAutomations, t]);

    return { folders, foldersLoadFailed, fetchFolders, createFolder, renameFolder, moveFolder, deleteFolder, moveToFolder };
}
