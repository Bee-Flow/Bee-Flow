import { useVariablePickerContext } from '@/components/automation/Builder/mapping/VariablePickerContext';
import { useTranslation } from '@/hooks/useTranslation';
import { FormRow, inputClass } from '../formPrimitives';
import type { RetryWaitTotalProps, RetrySectionProps } from '../collectionEditors.types';
import { retryTriesLabel, retryWaitLabel, retryChoices, retryRowCap } from './collectionEditors.helpers';

/** The try-again counts offered, as extra attempts AFTER the first one. */
const RETRY_TRY_COUNTS = [1, 2, 3, 5];

/** The waits offered, in the runner's own unit. */
const RETRY_WAIT_MS = [0, 2000, 5000, 15000, 30000, 60_000];

/** Two extra tries, five seconds apart — a rate limit's usual shape. */
const RETRY_DEFAULT = { max: 2, backoffMs: 5000 };

/** Half the default run budget (RUN_HARD_TIMEOUT_MS, 5 min) spent waiting. */
const RETRY_LONG_WAIT_MS = 150_000;

function RetryWaitTotal({ tries, waitMs, rowCap }: RetryWaitTotalProps) {
    const { t } = useTranslation();
    const worstCaseMs = tries * waitMs * rowCap;
    if (worstCaseMs <= 0) return null;
    const long = worstCaseMs >= RETRY_LONG_WAIT_MS;
    const seconds = Math.round(worstCaseMs / 1000);
    return (
        <p className={`text-[11px] font-medium ${long
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-[var(--text-secondary)]'}`}>
            {rowCap > 1
                ? t('automation_actions.retry.row_wait', 'Each row is tried again on its own, so waiting can add up to {seconds}s across all {rows} rows.', { seconds, rows: rowCap })
                : t('automation_actions.retry.wait', 'Waiting can add up to {seconds}s to this run.', { seconds })}
            {long && <> {t('automation_actions.retry.warning', 'This may run the automation out of time before the last attempt.')}</>}
        </p>
    );
}

function RetryPolicy({ draft, set }: RetrySectionProps) {
    const { t } = useTranslation();
    const { definition } = useVariablePickerContext();
    const policy = definition?.runPolicy as { retry?: { max?: number } } | undefined;
    const count = policy?.retry?.max ?? 0;
    const inherit = !definition ? t('automation_actions.retry.inherit', 'Use the automation default') : count === 1
        ? t('automation_actions.retry.one', 'Use the automation default (1 extra attempt)')
        : t('automation_actions.retry.inherited', 'Use the automation default ({count} extra attempts)', { count });
    const value = draft.retry == null ? 'inherit' : draft.retry.max > 0 ? 'custom' : 'never';
    const change = (mode: string) => set('retry', mode === 'inherit' ? null :
        mode === 'never' ? { max: 0, backoffMs: 0 } : { ...RETRY_DEFAULT });
    return (
        <FormRow label={t('automation_actions.retry.label', 'Retry policy')} htmlFor="retry-mode">
            <select id="retry-mode" className={inputClass()} value={value} onChange={e => change(e.target.value)}>
                <option value="inherit">{inherit}</option>
                <option value="never">{t('automation_actions.retry.off', 'Never retry this step')}</option>
                <option value="custom">{t('automation_actions.retry.custom', 'Set a retry limit for this step')}</option>
            </select>
        </FormRow>
    );
}

export function RetrySection({ draft, set }: RetrySectionProps) {
    const { t } = useTranslation();
    if (!draft || !('retry' in draft)) return null;
    if (['sharepoint_create_item', 'sharepoint_update_item', 'sharepoint_delete_item'].includes(draft.tool)) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.sites.no_retry', 'SharePoint changes run once. If a request times out, check the list before trying again.')}</p>;
    }
    const stored = draft.retry && Number(draft.retry.max) > 0 ? draft.retry : null;
    const enabled = !!stored;
    const tries = Number(stored?.max) || 1;
    const waitMs = Number(stored?.backoffMs) || 0;
    const patch = (over: { max: number; } | { backoffMs: number; }) => set('retry', { max: tries, backoffMs: waitMs, ...over });
    return (
        <div className="rounded-lg border border-[var(--border-default)] p-3 space-y-2 mt-2">
            <RetryPolicy draft={draft} set={set} />
            <p className="text-[11px] text-[var(--text-secondary)]">
                {t('automation_actions.retry.help', 'Retry temporary failures such as timeouts. Check that repeating the action is safe.')}
            </p>
            {enabled && (
                <div className="space-y-3 pt-1">
                    <FormRow label={t('automations.collection_editors.try_again', 'Try again')} htmlFor="retry-tries"
                        hint={t('automations.collection_editors.how_many_more_times_to_run', 'How many more times to run this step after the first attempt fails.')}>
                        <select
                            id="retry-tries"
                            value={tries}
                            onChange={(e) => patch({ max: Number(e.target.value) })}
                            className={inputClass()}
                        >
                            {retryChoices(RETRY_TRY_COUNTS, tries).map(n => (
                                <option key={n} value={n}>{retryTriesLabel(n, t)}</option>
                            ))}
                        </select>
                    </FormRow>
                    <FormRow label={t('automations.collection_editors.wait_before_trying_again', 'Wait before trying again')} htmlFor="retry-wait"
                        hint={t('automations.collection_editors.trying_again_immediately_usually_hits_the', 'Trying again immediately usually hits the same problem — a few seconds is enough for most of them to clear.')}>
                        <select
                            id="retry-wait"
                            value={waitMs}
                            onChange={(e) => patch({ backoffMs: Number(e.target.value) })}
                            className={inputClass()}
                        >
                            {retryChoices(RETRY_WAIT_MS, waitMs).map(ms => (
                                <option key={ms} value={ms}>{retryWaitLabel(ms, t)}</option>
                            ))}
                        </select>
                    </FormRow>
                    {/* The question every author asks next, answered before they
                        have to run it to find out. */}
                    <p className="text-[11px] text-[var(--text-secondary)]">
                        {t('automation_actions.retry.failed', 'After the last attempt the error follows the error branch or the automation’s failure policy. Run history shows the attempts.')}
                    </p>
                    <RetryWaitTotal tries={tries} waitMs={waitMs} rowCap={retryRowCap(draft.forEach)} />
                </div>
            )}
        </div>
    );
}
