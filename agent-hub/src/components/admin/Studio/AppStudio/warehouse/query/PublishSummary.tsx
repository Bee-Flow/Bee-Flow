/**
 * The summary before "Publish changes", in the right panel of a table: how many steps changed, and
 * what publishing does to the rows (changed, new, gone; server: goLive/recipeReconcile.mts
 * publishCounts). Nothing goes live until "Publish": the person who made the change confirms it
 * here, so the refresh it starts never comes back to them as rows waiting for a decision.
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { ModelTablesApi, RecipeStep } from '@/api/studioWarehouseModels';
import { usePublishCounts } from '../models/modelTableQueries';
import { refusalText } from '../sourcesModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface PublishSummaryProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    tableName: string;
    steps: RecipeStep[];
    changedSteps: number;
    format: (n: number) => string;
    busy?: boolean;
    disabled?: boolean;
    onPublish: () => void;
    onBack: () => void;
}

function Count({ n, label, format }: { n: number; label: string; format: (n: number) => string }) {
    return (
        <div className="flex flex-col rounded-lg border px-3 py-2 border-[var(--border-default)]" data-testid="publish-count">
            <span className="text-lg font-semibold text-[var(--text-primary)]">{format(n)}</span>
            <span className={MUTED}>{label}</span>
        </div>
    );
}

export default function PublishSummary({ api, appId, tableId, tableName, steps, changedSteps, format, busy = false, disabled = false, onPublish, onBack }: PublishSummaryProps) {
    const { t } = useTranslation();
    const q = usePublishCounts(api, appId, tableId, steps);
    const c = q.data;
    return (
        <section className="flex flex-col gap-3" data-testid="publish-summary" aria-label={t('studio_table.publish.title', 'Publish changes to {name}', { name: tableName })}>
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_table.publish.title', 'Publish changes to {name}', { name: tableName })}</h3>
            <p className="text-xs text-[var(--text-secondary)]">{changedSteps === 1 ? t('studio_table.publish.one_step', '1 changed step.') : t('studio_table.publish.steps', '{n} changed steps.', { n: format(changedSteps) })}</p>
            {q.isPending && q.fetchStatus !== 'idle' ? <p className={MUTED} role="status">{t('studio_table.publish.counting', 'Counting what changes…')}</p> : null}
            {c ? (
                <>
                    <div className="grid grid-cols-3 gap-2">
                        <Count n={c.changed} label={t('studio_table.publish.changed', 'rows change')} format={format} />
                        <Count n={c.added} label={t('studio_table.publish.added', 'rows are new')} format={format} />
                        <Count n={c.removed} label={t('studio_table.publish.removed', 'rows disappear')} format={format} />
                    </div>
                    <p className={MUTED}>{t('studio_table.publish.totals', 'The table goes from {before} to {after} rows.', { before: format(c.rowsLive), after: format(c.rowsNext) })}</p>
                    {c.rowsLive > 0 && !c.byGroup ? <p className={MUTED}>{t('studio_table.publish.totals_only', 'This table has no column to match rows by, so only the totals are compared.')}</p> : null}
                </>
            ) : null}
            {q.error ? <p className="text-xs text-[var(--text-secondary)]" role="alert">{t('studio_table.publish.count_failed', 'What changes could not be counted: {reason} You can publish anyway.', { reason: refusalText(q.error, t) })}</p> : null}
            <p className={MUTED}>{t('studio_table.publish.note', 'Until you publish, the app keeps using the published table. What you publish here goes live after its refresh; it does not wait for you again.')}</p>
            <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" disabled={disabled || (q.isPending && q.fetchStatus !== 'idle')} busy={busy} onClick={onPublish}>{t('studio_table.publish.confirm', 'Publish')}</Button>
                <Button size="sm" variant="ghost" onClick={onBack}>{t('studio_table.publish.back', 'Back to the draft')}</Button>
            </div>
        </section>
    );
}
