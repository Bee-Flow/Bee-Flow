import { useCallback, useRef, useState } from 'react';
import { canEditAutomation } from '@/api/queries/automation/runAccess';
import type useAutomationApi from '@/hooks/useAutomationApi';
import { useTranslation } from '@/hooks/useTranslation';
import { errorCode, errorMessage, errorStatus } from '@/utils/caughtError';
import { toast } from '../shared/Toast';
import { unwrapRow, type RowAnswer } from './Builder/unwrapRow';
import { liveStateOf } from './Builder/header/liveState';
import type { AutomationRow } from './Builder/useBuilderHydration';
import type { AutomationListRow } from './useAutomationLibrary';

type ReviewedRow = AutomationRow & { id: string; draftRevision: string };
type Api = Pick<ReturnType<typeof useAutomationApi>, 'getAutomation' | 'activate' | 'deactivate'>;

function current(row: AutomationRow | null | undefined, listed: AutomationListRow): row is ReviewedRow {
    if (row?.id !== listed.id || !row.draftRevision || !canEditAutomation(row)) return false;
    if (row.isActive !== listed.isActive) return false;
    // A pause has no confirmation screen. Do not pause a replacement version
    // that another editor published while this list sat open.
    return !row.isActive || listed.liveVersion === undefined || listed.liveVersion === row.liveVersion;
}

/**
 * A library row is only a summary. Read the current editable revision before
 * acting, and use the same review as the editor for every live activation.
 */
export function useLibraryActivation(api: Api, refresh: () => Promise<void>, openDraft: (id: string) => void) {
    const { t } = useTranslation();
    const pending = useRef(new Set<string>());
    const review = useRef(0);
    const [activation, setActivation] = useState<ReviewedRow | null>(null);

    const stale = useCallback(() => {
        toast.info(t('automation_library.changed', 'This automation or your access changed. Check the refreshed list and try again.'));
        return refresh();
    }, [refresh, t]);

    const failed = useCallback(async (row: AutomationListRow, err: unknown) => {
        if (['automation_changed', 'version_changed'].includes(errorCode(err) || '')) return stale();
        const params = { title: row.title || row.id, message: errorMessage(err) || '' };
        toast.error(row.isActive
            ? t('automation_library.pause_failed', 'Could not pause “{title}”. {message}', params)
            : t('automation_library.activate_failed', 'Could not activate “{title}”. {message}', params));
        if ([401, 403, 404].includes(errorStatus(err) || 0)) await refresh();
    }, [refresh, stale, t]);

    const change = useCallback(async (row: ReviewedRow) => {
        const post = row.isActive ? api.deactivate : api.activate;
        const saved = unwrapRow(await post<RowAnswer>(row.id, row.draftRevision));
        if (saved?.id !== row.id || saved.isActive !== !row.isActive) return stale();
        const title = saved.title || row.title || row.id;
        toast.success(saved.isActive
            ? t('automation_library.activated', '“{title}” is active.', { title })
            : t('automation_library.paused', '“{title}” is paused.', { title }));
        await refresh();
    }, [api, refresh, stale, t]);

    const toggleAutomation = useCallback(async (row: AutomationListRow) => {
        if (pending.current.has(row.id)) return;
        const request = ++review.current;
        pending.current.add(row.id);
        try {
            const latest = unwrapRow(await api.getAutomation<RowAnswer>(row.id));
            if (request !== review.current) return;
            if (!current(latest, row)) return await stale();
            if (latest.isActive) await change(latest);
            else if (liveStateOf(latest).notDeployed) openDraft(row.id);
            else setActivation(latest);
        } catch (err) {
            await failed(row, err);
        } finally {
            pending.current.delete(row.id);
        }
    }, [api, change, failed, openDraft, stale]);

    const confirmActivation = async () => {
        if (!activation || pending.current.has(activation.id)) return;
        pending.current.add(activation.id);
        setActivation(null);
        try { await change(activation); }
        catch (err) { await failed(activation, err); }
        finally { pending.current.delete(activation.id); }
    };

    const cancelActivation = () => setActivation(null);
    const editActivation = () => {
        cancelActivation();
        if (activation) openDraft(activation.id);
    };
    return { toggleAutomation, activation, confirmActivation, cancelActivation, editActivation };
}
