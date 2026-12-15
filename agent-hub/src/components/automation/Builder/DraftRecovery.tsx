import { useState } from 'react';
import { AlertTriangle, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { useBuilderConfirm } from './BuilderConfirmContext';
import type DraftQueue from './draftQueue';
import type { AutomationRow } from './useBuilderHydration';
import type { FlowDefinition } from './flow/types';
import { unwrapRow, type RowAnswer } from './unwrapRow';

interface DraftRecoveryProps {
    row: AutomationRow | null | undefined;
    queue: DraftQueue;
    failure: unknown;
    retry: () => void;
    reload: (id: string) => Promise<unknown>;
    create: (body: unknown) => Promise<unknown>;
    onOpenCopy?: (id: string) => void;
    onReplace: (row: AutomationRow) => void;
}

// As with the library's duplicate action, the app button must keep pointing
// to the original. Do not copy the chat, run history or live state.
function copyGraph(source: FlowDefinition) {
    const graph = structuredClone(source);
    for (const flow of [graph, ...Object.values(graph.layers || {})]) {
        if (flow.trigger) delete flow.trigger.appRef;
        for (const trigger of flow.triggers || []) delete trigger.appRef;
    }
    return graph;
}

function copyBody(row: AutomationRow, pending: Record<string, unknown>, title: string) {
    const definition = (pending.definition as FlowDefinition | undefined) || row.definition;
    if (!definition) return null;
    return {
        title,
        description: pending.description ?? row.description ?? '',
        definition: copyGraph(definition),
    };
}

const SECONDARY = 'inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] disabled:opacity-60';

async function stageConflictingEdits(queue: DraftQueue) {
    // An already conflicted writer stages local edits but cannot PUT
    // them to the original. Include edits inside the 600ms debounce.
    if (queue.localEdit) {
        const previous = queue.pending;
        try { await queue.flushEditor(); } catch (e) {
            if ((e as { code?: string })?.code !== 'automation_changed' || queue.pending === previous) throw e;
        }
    }
}

/** A transient toast cannot protect local work. Leave the options visible until resolved. */
export default function DraftRecovery({ row, queue, failure, retry, reload, create, onOpenCopy, onReplace }: DraftRecoveryProps) {
    const { t } = useTranslation();
    const confirm = useBuilderConfirm();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const conflict = (failure as { code?: string } | null)?.code === 'automation_changed';
    const unavailable = t('automation_canvas.recovery_unavailable', 'Your changes are still here. The server could not complete this action.');

    async function loadSaved(id: string, pending: Record<string, unknown> | null) {
        const edit = queue.localEdit;
        const agreed = (!pending && !edit) || await confirm({
            title: t('automation_canvas.discard_title', 'Discard your unsaved changes?'),
            description: t('automation_canvas.discard_body', 'This opens the latest saved version. Your local edits will be lost.'),
            confirmLabel: t('automation_canvas.discard_confirm', 'Discard and reload'),
            cancelLabel: t('automation_canvas.repeat_cancel', 'Cancel'),
            destructive: true,
        });
        if (!agreed) return true;
        const current = unwrapRow(await reload(id) as RowAnswer);
        if (current?.id !== id || !current?.definition || current.definitionRedacted) throw new Error(unavailable);
        if (queue.localEdit === edit && queue.pending === pending && (pending || !queue.dirty)) { onReplace(current); return true; }
        return false;
    }

    async function saveCopy(id: string) {
        if (!row || !onOpenCopy) throw new Error(unavailable);
        await stageConflictingEdits(queue);
        const pending = queue.pending;
        const edit = queue.localEdit;
        if (!pending) throw new Error(unavailable);
        const title = t('automation_canvas.recovery_title', '{title} (my edits)', { title: String(pending.title || row.title || '') });
        const body = copyBody(row, pending, title);
        if (!body) throw new Error(unavailable);
        const copy = unwrapRow(await create(body) as RowAnswer);
        if (!copy?.id || copy.id === id) throw new Error(unavailable);
        if (queue.localEdit === edit && queue.pending === pending && queue.discard()) { onOpenCopy(copy.id); return true; }
        return false;
    }

    async function recover(kind: 'reload' | 'copy') {
        if (!row?.id || busy) return;
        const pending = queue.pending;
        if (!queue.hasChanges && kind === 'copy') return;
        setBusy(true);
        setError('');
        try {
            const done = kind === 'reload' ? await loadSaved(row.id, pending) : await saveCopy(row.id);
            if (done) return;
            setError(t('automation_canvas.recovery_new_edits', 'You made another change. This tab has stayed open to keep it.'));
        } catch (e) {
            setError(messageOf(e, unavailable));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div role="alert" className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--warning)]/40 bg-[var(--warning)]/10 px-5 py-3 text-[13px]">
            <AlertTriangle size={18} aria-hidden="true" className="text-[var(--warning-ink)]" />
            <div className="flex-1 min-w-56">
                <RecoveryIntro conflict={conflict} hasEdits={queue.hasChanges} />
                {error && <p className="text-[var(--error-ink)]">{error}</p>}
            </div>
            {row?.id && <button className={SECONDARY} type="button" disabled={busy} onClick={() => recover('reload')}>
                <RefreshCw size={14} />{t('automation_canvas.reload_saved', 'Load saved version')}
            </button>}
            {conflict && queue.hasChanges && onOpenCopy && <button className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--text-primary)] text-[var(--bg-primary)] px-3 py-1.5 font-semibold disabled:opacity-60" type="button" disabled={busy} onClick={() => recover('copy')}>
                <Copy size={14} />{t('automation_canvas.recover_copy', 'Save as a separate draft')}
            </button>}
            {!conflict && <button className={SECONDARY} type="button" disabled={busy} onClick={retry}>
                <RotateCcw size={14} />{t('automation_canvas.retry_save', 'Save again')}
            </button>}
        </div>
    );
}

function RecoveryIntro({ conflict, hasEdits }: { conflict: boolean; hasEdits: boolean }) {
    const { t } = useTranslation();
    const guidance = hasEdits
        ? t('automation_canvas.local_edits', 'Your edits are in this tab. The saved version has not been overwritten.')
        : t('automation_canvas.review_latest', 'No action was started. Load the saved version and review the changes before trying again.');
    return (
        <>
            <p className="font-semibold text-[var(--text-primary)]">
                {conflict ? t('automation_canvas.changed_elsewhere', 'This automation changed in another editor')
                    : t('automation_canvas.save_problem', 'Your latest changes are not saved')}
            </p>
            <p className="text-[var(--text-secondary)]">
                {conflict ? guidance : t('automation_canvas.retry_edits', 'Keep this tab open. Check your connection or correct the highlighted fields, then save again.')}
            </p>
        </>
    );
}
