import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { retriedRunId, useRetryRun, type RunRowData } from '@/api/queries/automation/runs';
import { runStartRefusal } from '@/api/queries/automation/runAccess';
import { toast } from '@/components/shared/Toast';
import { useBuilderConfirm } from '../BuilderConfirmContext';
import { confirmRetry } from './retryPrompt';

export default function useRepeatRun(automationId: string, onOpenRun: (id: string) => void) {
    const { t } = useTranslation();
    const ask = useBuilderConfirm();
    const retry = useRetryRun(automationId);
    const [repeatingId, setRepeatingId] = useState<string | null>(null);
    const onRetry = async (run: RunRowData) => {
        if (repeatingId) return;
        setRepeatingId(run.id);
        try {
            if (!await confirmRetry(t, ask, run)) return;
            const next = retriedRunId(await retry.mutateAsync(run.id));
            if (next) onOpenRun(next);
            else toast.info(t('runs.tab.retry_pending', 'Started again. It shows up in the list in a moment.'));
        } catch (e) {
            toast.error(runStartRefusal(t, e) || t('runs.tab.retry_failed', 'Could not start the run again.'));
        } finally {
            setRepeatingId(null);
        }
    };
    return { onRetry, repeatingId };
}
