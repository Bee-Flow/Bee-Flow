/**
 * New rows of a model table that a check held back (a check of severity "block" failed): the table
 * keeps its previous rows until the owner lets the new ones through or turns them down. Shown at the
 * top of the model table's panel while there are any (server: modelTables.mts decideHeld).
 */
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { ModelTablesApi, ModelTableView } from '@/api/studioWarehouseModels';
import { refusalText, runOutcomeText } from '../sourcesModel';
import { useModelChange } from '../models/modelTableQueries';

/** The problems of rows a changed recipe held (server: warehouse/runProblem.mts). */
const SHIFTS = new Set(['recipe_shifted', 'recipe_rows_shifted']);

export interface HeldRowsProps {
    api: ModelTablesApi;
    appId: string;
    table: ModelTableView;
    disabled?: boolean;
}

export default function HeldRows({ api, appId, table, disabled = false }: HeldRowsProps) {
    const { t } = useTranslation();
    const decide = useModelChange(appId, (decision: 'approve' | 'reject') => api.decideHeld(appId, table.id, decision));
    if (!table.held) return null;
    const send = (decision: 'approve' | 'reject') => decide.mutate(decision, {
        onSuccess: () => toast.success(decision === 'approve'
            ? t('studio_warehouse.held.approved', 'The new rows take the table\'s place in a moment.')
            : t('studio_warehouse.held.rejected', 'The new rows are turned down; the table keeps its rows.')),
        onError: (e) => toast.error(refusalText(e, t)),
    });
    const why = table.lastRun ? runOutcomeText(table.lastRun, t) : '';
    // Rows a changed recipe held: the sentence above already gives its counts; the run log's text is for the log.
    const ownSentence = !!table.lastRun?.problem && SHIFTS.has(table.lastRun.problem.reason);
    return (
        <section className="flex flex-col gap-2 rounded-lg border p-3 border-[var(--border-default)]" role="status" data-testid="held-rows">
            <p className="text-sm font-medium text-[var(--text-primary)]">{t('studio_warehouse.held.title', 'New rows wait for you')}</p>
            {why ? <p className="text-xs text-[var(--text-secondary)]">{why}</p> : null}
            {/* The counts per check and the names the owner gave the checks, as the run log keeps them (never a value of a row). */}
            {table.lastRun?.error && !ownSentence ? (
                <details className="text-xs text-[var(--text-tertiary)]">
                    <summary className="cursor-pointer">{t('studio_warehouse.held.details', 'Which checks failed')}</summary>
                    <p className="mt-1">{table.lastRun.error}</p>
                </details>
            ) : null}
            <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" disabled={disabled} busy={decide.isPending} onClick={() => send('approve')}>{t('studio_warehouse.held.approve', 'Let them through')}</Button>
                <Button size="sm" variant="ghost" disabled={disabled} busy={decide.isPending} onClick={() => send('reject')}>{t('studio_warehouse.held.reject', 'Turn them down')}</Button>
            </div>
        </section>
    );
}
