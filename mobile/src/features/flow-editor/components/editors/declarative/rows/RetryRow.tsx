/**
 * "Try again if this step fails" — the web's RetrySection. The words are the
 * consequence, never the mechanism ("Wait before trying again", not
 * "backoff"); the rules are retry.ts.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { SelectField } from '@/features/flow-editor/components/fields';
import { Text } from '@/shared/ui';

import {
    activeRetry,
    RETRY_DEFAULT,
    RETRY_TRY_COUNTS,
    RETRY_WAIT_MS,
    retryChoices,
    retryRowCap,
    retryTriesLabel,
    retryWaitLabel,
    retryWaitTotal,
    type Retry,
} from './retry';

function WaitTotal({ retry, rowCap }: { retry: Retry; rowCap: number }) {
    const t = useTranslation();
    const total = retryWaitTotal(retry, rowCap);
    if (!total) return null;
    const line =
        rowCap > 1
            ? t('mobile.flow.retry.total_rows', 'Each row is tried again on its own, so waiting can add up to {s}s across all {rows} rows', { s: total.seconds, rows: rowCap })
            : t('mobile.flow.retry.total', 'Waiting can add up to {s}s to this run', { s: total.seconds });
    const tail = total.long ? t('mobile.flow.retry.too_long', ' — long enough to run the automation out of time before the tries run out.') : '.';
    return (
        <Text variant="caption" weight="medium" tone={total.long ? 'warning' : 'secondary'}>
            {line + tail}
        </Text>
    );
}

export function RetryRow({ value, tool, forEach, onChange, disabled }: { value: unknown; tool?: unknown; forEach: unknown; onChange: (next: Retry | null) => void; disabled?: boolean }) {
    const t = useTranslation();
    const retry = activeRetry(value);
    const set = (patch: Partial<Retry>) => retry && onChange({ ...retry, ...patch });
    if (['sharepoint_create_item', 'sharepoint_update_item', 'sharepoint_delete_item'].includes(String(tool))) {
        return <Text variant="caption" tone="secondary">{t('automation_actions.sites.no_retry', 'SharePoint changes run once. If a request times out, check the list before trying again.')}</Text>;
    }
    const mode = value == null ? 'inherit' : retry ? 'custom' : 'never';
    return (
        <>
            <SelectField
                label={t('automation_actions.retry.label', 'Retry policy')}
                hint={t('automation_actions.retry.help', 'Retry temporary failures such as timeouts. Check that repeating the action is safe.')}
                disabled={disabled}
                value={mode}
                options={[
                    { value: 'inherit', label: t('automation_actions.retry.inherit', 'Use the automation default') },
                    { value: 'never', label: t('automation_actions.retry.off', 'Never retry this step') },
                    { value: 'custom', label: t('automation_actions.retry.custom', 'Set a retry limit for this step') },
                ]}
                onChange={choice => onChange(choice === 'inherit' ? null : choice === 'never' ? { max: 0, backoffMs: 0 } : { ...RETRY_DEFAULT })}
            />
            {retry ? (
                <>
                    <SelectField
                        label={t('mobile.flow.retry.tries', 'Try again')}
                        hint={t('automations.collection_editors.how_many_more_times_to_run', 'How many more times to run this step after the first attempt fails.')}
                        value={String(retry.max)}
                        options={retryChoices(RETRY_TRY_COUNTS, retry.max).map((n) => ({ value: String(n), label: retryTriesLabel(n) }))}
                        onChange={(v) => set({ max: Number(v) })}
                        disabled={disabled}
                    />
                    <SelectField
                        label={t('automations.collection_editors.wait_before_trying_again', 'Wait before trying again')}
                        hint={t('automations.collection_editors.trying_again_immediately_usually_hits_the', 'Trying again immediately usually hits the same problem — a few seconds is enough for most of them to clear.')}
                        value={String(retry.backoffMs)}
                        options={retryChoices(RETRY_WAIT_MS, retry.backoffMs).map((ms) => ({ value: String(ms), label: retryWaitLabel(ms) }))}
                        onChange={(v) => set({ backoffMs: Number(v) })}
                        disabled={disabled}
                    />
                    <WaitTotal retry={retry} rowCap={retryRowCap(forEach)} />
                </>
            ) : null}
        </>
    );
}
