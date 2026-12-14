import { useCallback, useRef, useState } from 'react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type useAutomationApi from '@/hooks/useAutomationApi';
import { errorMessage } from '@/utils/caughtError';
import { toast } from '../shared/Toast';
import type { AutomationListRow } from './useAutomationLibrary';

export type FileFeedback =
    | { kind: 'import' | 'export' | 'refused'; messages: string[] }
    | { kind: 'clipboard'; id: string; label?: string };

type Api = Pick<ReturnType<typeof useAutomationApi>, 'exportAutomation' | 'importAutomation'>;
interface ExportFile { format?: string; automation?: unknown }
interface ImportReply { automation?: { id?: string }; warnings?: unknown }

/** Exports report plain strings. Import checks carry a message and sometimes a fix. */
function messagesOf(findings: unknown): string[] {
    if (!Array.isArray(findings)) return [];
    const messages = new Set<string>();
    for (const entry of findings) {
        const item: unknown = entry;
        if (typeof item === 'string' && item.trim()) messages.add(item.trim());
        if (!item || typeof item !== 'object') continue;
        const message = 'message' in item && typeof item.message === 'string' ? item.message : '';
        const hint = 'hint' in item && typeof item.hint === 'string' ? item.hint : '';
        if (message || hint) messages.add([message, hint].filter(Boolean).join(' '));
    }
    return [...messages];
}

/**
 * Only the portable envelope may be downloaded. The ordinary automation row
 * contains the builder conversation, account ids and captured live data.
 */
function download(envelope: ExportFile, title: string) {
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
        const link = document.createElement('a');
        link.href = url;
        link.download = `${title.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.json`;
        link.click();
    } finally {
        // Chrome needs the object URL to outlive the click.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

async function readExport(file: File, t: TranslateFn) {
    const text = await file.text();
    let payload: ExportFile | null;
    try { payload = JSON.parse(text); }
    catch { toast.error(t('automation_library.bad_json', 'That file is not JSON.')); return null; }
    if (payload?.format !== 'beeflow.automation') {
        toast.error(t('automation_library.bad_export', 'That is not a Bee Flow automation export.'));
        return null;
    }
    return payload;
}

export function useAutomationFiles(api: Api, refresh: () => Promise<void>, open: (id: string) => void) {
    const { t } = useTranslation();
    const [fileFeedback, setFileFeedback] = useState<FileFeedback | null>(null);
    const importing = useRef(false);

    const exportAutomationJson = useCallback(async (a: AutomationListRow) => {
        try {
            const response = await api.exportAutomation<{ envelope?: ExportFile; warnings?: unknown }>(a.id);
            if (response?.envelope?.format !== 'beeflow.automation' || !response.envelope.automation) {
                toast.error(t('automation_library.export_failed', 'Could not export this automation.'));
                return;
            }
            download(response.envelope, a.title || 'automation');
            const messages = messagesOf(response.warnings);
            if (messages.length) setFileFeedback({ kind: 'export', messages });
        } catch (err) {
            toast.error(errorMessage(err) || t('automation_library.export_failed', 'Could not export this automation.'));
        }
    }, [api, t]);

    /** Import always creates a new draft and never replaces an existing automation. */
    const importAutomationFile = useCallback(async (file: File | null) => {
        if (!file) return;
        if (importing.current) {
            toast.info(t('automation_library.import_busy', 'Wait for the current import to finish.'));
            return;
        }
        importing.current = true;
        try {
            const payload = await readExport(file, t);
            if (!payload) return;
            const result = await api.importAutomation<ImportReply>(payload);
            await refresh();
            const id = result?.automation?.id;
            if (typeof id !== 'string' || !id.trim()) {
                toast.error(t('automation_library.missing_id', 'The server did not return an ID. Check your library before trying again.'));
                return;
            }
            open(id);
            const messages = messagesOf(result.warnings);
            if (messages.length) setFileFeedback({ kind: 'import', messages });
            else toast.success(t('automation_library.imported', 'Imported as a draft.'));
        } catch (err) {
            const messages = messagesOf(err && typeof err === 'object' && 'details' in err ? err.details : null);
            if (messages.length) setFileFeedback({ kind: 'refused', messages });
            else toast.error(errorMessage(err) || t('automation_library.import_failed', 'Could not import that file.'));
        } finally {
            importing.current = false;
        }
    }, [api, refresh, open, t]);

    const copyAutomationId = useCallback(async (a: AutomationListRow) => {
        try {
            await navigator.clipboard.writeText(a.id);
            toast.success(t('automation_library.copied', 'Automation ID copied.'));
        } catch {
            setFileFeedback({ kind: 'clipboard', id: a.id });
        }
    }, [t]);

    return { fileFeedback, setFileFeedback, exportAutomationJson, importAutomationFile, copyAutomationId };
}
