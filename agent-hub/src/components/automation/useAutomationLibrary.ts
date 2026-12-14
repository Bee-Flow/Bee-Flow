import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import useAutomationApi from '../../hooks/useAutomationApi';
import { toast } from '../shared/Toast';
import useAutomationFolders from './useAutomationFolders';
import {
    duplicateAutomationOnServer,
    invalidateAutomationTrash,
} from '../../api/queries/automation/library';
import { errorStatus } from '../../utils/caughtError';
import { useLibraryCount, useLibraryRows } from './useLibraryRows';
import { useTranslation } from '@/hooks/useTranslation';
import { useAutomationFiles } from './useAutomationFiles';
import { useActiveRunIds } from './useActiveRunIds';

/** One row of the sidebar's automation list. */
export interface AutomationListRow {
    id: string;
    title?: string;
    description?: string | null;
    /** null = at the top level, outside every folder. */
    folderId?: string | null;
    isActive?: boolean;
    isDraft?: boolean;
    definition?: unknown;
    [key: string]: unknown;
}

/** One sidebar folder. */
export interface AutomationFolder {
    id: string;
    name?: string;
    /** The folder it sits in; null = at the top level. */
    parentId?: string | null;
    [key: string]: unknown;
}

/** One reusable Step (an automation of kind 'block'). */
interface StepRow {
    id: string;
    title?: string;
    [key: string]: unknown;
}

export interface AutomationLibrary extends ReturnType<typeof useAutomationFiles> {
    automationApi: ReturnType<typeof useAutomationApi>;
    automations: AutomationListRow[];
    setAutomations: Dispatch<SetStateAction<AutomationListRow[]>>;
    folders: AutomationFolder[];
    automationsLoading: boolean;
    /** The last list read failed: the list on screen is not the truth (and may be empty for that reason alone). */
    automationsLoadFailed: boolean;
    pendingDeleteAutomation: AutomationListRow | null;
    setPendingDeleteAutomation: Dispatch<SetStateAction<AutomationListRow | null>>;
    steps: StepRow[];
    stepsLoading: boolean;
    stepsLoadFailed: boolean;
    foldersLoadFailed: boolean;
    /** Ids of the automations executing right now — the sidebar's live dot. */
    activeRunIds: Set<string>;
    fetchAutomations: () => Promise<void>;
    fetchFolders: () => Promise<void>;
    createFolder: (name: string, parentId?: string | null) => Promise<void>;
    moveFolder: (id: string, parentId: string | null) => Promise<void>;
    renameFolder: (id: string, name: string) => Promise<void>;
    deleteFolder: (folder: AutomationFolder) => Promise<void>;
    moveToFolder: (automationId: string, folderId: string | null) => Promise<void>;
    fetchSteps: () => Promise<void>;
    onDeleteStep: (step: StepRow) => Promise<void>;
    toggleAutomation: (a: AutomationListRow) => Promise<void>;
    requestDeleteAutomation: (a: AutomationListRow) => void;
    confirmDeleteAutomation: () => Promise<void>;
    duplicateAutomation: (a: AutomationListRow) => Promise<void>;
}

export interface UseAutomationLibraryOptions {
    confirm: (opts: {
        title: string;
        description?: string;
        confirmLabel?: string;
        destructive?: boolean;
    }) => Promise<boolean>;
    builderAutomationId: string | null;
    openingBuilder: boolean;
    listFlyoutOpen?: boolean;
    builderStepId: string | null;
    setBuilderAutomationId: (id: string | null) => void;
    setBuilderInitialTab: (tab: 'history' | null) => void;
    setBuilderStepId: (id: string | null) => void;
    setOpeningBuilder: (opening: boolean) => void;
    setListFlyoutOpen: (open: boolean) => void;
}

/** What a failed request said, for a toast the user can act on. */
const failureText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Everything the sidebar lists: automations, their folders, the reusable
 * Steps, and which of them are running right now. Every action here is a
 * call plus the refetch that keeps the list true — the list is the source of
 * truth for the sidebar, Cmd/Ctrl+K and the open builder alike.
 *
 * The builder setters come in because a duplicate, an import and a delete all
 * move the user: a fresh copy opens, an imported automation opens, and deleting
 * the open one closes it.
 */
export default function useAutomationLibrary({
    confirm, builderAutomationId, openingBuilder, builderStepId, listFlyoutOpen,
    setBuilderAutomationId, setBuilderInitialTab, setBuilderStepId, setOpeningBuilder, setListFlyoutOpen,
}: UseAutomationLibraryOptions): AutomationLibrary {
    const { t } = useTranslation();
    const automationApi = useAutomationApi();
    const { rows: automations, setRows: setAutomations, loading: automationsLoading, failed: automationsLoadFailed, refresh: fetchAutomations } =
        useLibraryRows<AutomationListRow>('automations', automationApi.listAutomations, builderAutomationId !== null || openingBuilder);
    const { rows: steps, loading: stepsLoading, failed: stepsLoadFailed, refresh: fetchSteps } =
        useLibraryRows<StepRow>('steps', automationApi.listSteps, builderStepId !== null);
    useLibraryCount(automations, !automationsLoading && !automationsLoadFailed);
    const [pendingDeleteAutomation, setPendingDeleteAutomation] = useState<AutomationListRow | null>(null);
    const { folders, foldersLoadFailed, fetchFolders, createFolder, renameFolder, moveFolder, deleteFolder, moveToFolder } = useAutomationFolders({
        automationApi, automations, setAutomations, fetchAutomations,
    });

    const openDraft = useCallback((id: string) => {
        setListFlyoutOpen(false);
        setBuilderStepId(null);
        setBuilderInitialTab(null);
        setBuilderAutomationId(id);
    }, [setListFlyoutOpen, setBuilderStepId, setBuilderInitialTab, setBuilderAutomationId]);
    const files = useAutomationFiles(automationApi, fetchAutomations, openDraft);

    const onDeleteStep = useCallback(async (step: StepRow) => {
        if (!step?.id) return;
        const title = step.title || t('automation_library.untitled_block', 'Untitled building block');
        if (!(await confirm({
            title: t('automation_library.delete_block', 'Delete the building block “{title}”?', { title }),
            description: t('automation_library.delete_block_note', 'This permanently deletes the building block.'),
            confirmLabel: t('studio_misc.menu.delete', 'Delete'), destructive: true,
        }))) return;
        try {
            await automationApi.deleteStep(step.id);
            if (builderStepId === step.id) setBuilderStepId(null);
            await fetchSteps();
        } catch (err) {
            if (errorStatus(err) === 409) {
                toast.error(t('automation_library.block_in_use', 'Remove this building block from the automations using it before deleting it.'));
            } else {
                toast.error(t('automation_library.block_delete_failed', 'Could not delete the building block. {message}', { message: failureText(err) }));
            }
        }
    }, [automationApi, fetchSteps, builderStepId, confirm, setBuilderStepId, t]);

    const libraryVisible = !!listFlyoutOpen || (!openingBuilder && builderAutomationId === null && builderStepId === null);
    const activeRunIds = useActiveRunIds(automationApi, fetchAutomations, libraryVisible);

    // Per-row in-flight dedupe for the active/pause toggle. Without this,
    // a rapid double-click fires two PATCHes against the same automation
    // (the second sees the post-first state and immediately reverses it).
    // The ref-based check survives stale React state and the toast
    // surfaces failures the user used to only see in console.warn.
    const togglePendingRef = useRef<Set<string>>(new Set());
    const toggleAutomation = useCallback(async (a: AutomationListRow) => {
        if (togglePendingRef.current.has(a.id)) return;
        togglePendingRef.current.add(a.id);
        try {
            if (a.isActive) await automationApi.deactivate(a.id);
            else await automationApi.activate(a.id);
            await fetchAutomations();
        } catch (err) {
            console.warn('[AITasksDesigner] toggleAutomation failed:', failureText(err));
            const params = { title: a.title || a.id, message: failureText(err) };
            toast.error(a.isActive
                ? t('automation_library.pause_failed', 'Could not pause “{title}”. {message}', params)
                : t('automation_library.activate_failed', 'Could not activate “{title}”. {message}', params));
        } finally {
            togglePendingRef.current.delete(a.id);
        }
    }, [automationApi, fetchAutomations, t]);

    const requestDeleteAutomation = useCallback((a: AutomationListRow) => setPendingDeleteAutomation(a), []);
    // The dialog stays up until the delete and the re-read are done; a second
    // click in that window must not send a second DELETE.
    const deletePendingRef = useRef(false);
    const confirmDeleteAutomation = useCallback(async () => {
        if (!pendingDeleteAutomation || deletePendingRef.current) return;
        deletePendingRef.current = true;
        try {
            // A delete moves the automation to the trash (runs are kept); the
            // "Recently deleted" section reads it fresh.
            await automationApi.deleteAutomation(pendingDeleteAutomation.id);
            invalidateAutomationTrash();
            if (builderAutomationId === pendingDeleteAutomation.id) {
                setBuilderAutomationId(null);
                setOpeningBuilder(false);
            }
            await fetchAutomations();
        } catch (err) {
            console.warn('[AITasksDesigner] deleteAutomation failed:', failureText(err));
            toast.error(t('automation_library.trash_failed', 'Could not move the automation to the trash. {message}', { message: failureText(err) }));
        } finally {
            deletePendingRef.current = false;
        }
        setPendingDeleteAutomation(null);
    }, [pendingDeleteAutomation, automationApi, fetchAutomations, builderAutomationId, setBuilderAutomationId, setOpeningBuilder, t]);

    /** Duplicate an automation: a draft copy without runs, made by the
     *  server (POST /:id/duplicate), which also drops the app-button link
     *  and records "Copied from" as the copy's first version. */
    const duplicating = useRef(new Set<string>());
    const duplicateAutomation = useCallback(async (a: AutomationListRow) => {
        if (duplicating.current.has(a.id)) return;
        duplicating.current.add(a.id);
        try {
            const newId = await duplicateAutomationOnServer(a.id);
            await fetchAutomations();
            if (newId) openDraft(newId);
            else toast.error(t('automation_library.missing_id', 'The server did not return an ID. Check your library before trying again.'));
        } catch (err) {
            console.warn('[AITasksDesigner] duplicateAutomation failed:', failureText(err));
            toast.error(t('automation_library.duplicate_failed', 'Could not duplicate the automation. {message}', { message: failureText(err) }));
        } finally {
            duplicating.current.delete(a.id);
        }
    }, [fetchAutomations, openDraft, t]);

    return {
        automationApi,
        automations, setAutomations,
        folders,
        automationsLoading,
        automationsLoadFailed,
        pendingDeleteAutomation, setPendingDeleteAutomation,
        steps,
        stepsLoading, stepsLoadFailed, foldersLoadFailed,
        activeRunIds,
        fetchAutomations,
        fetchFolders,
        createFolder,
        moveFolder,
        renameFolder,
        deleteFolder,
        moveToFolder,
        fetchSteps,
        onDeleteStep,
        toggleAutomation,
        requestDeleteAutomation,
        confirmDeleteAutomation,
        duplicateAutomation,
        ...files,
    };
}
