import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { RunPauseActions } from './runIdentity';
import type { BuildTabProps } from './buildTabTypes';

type Options = Pick<BuildTabProps, 'openNdv' | 'onStopRun' | 'onRestartWithAnswers' | 'onFollowRun'>;
type Pending = { id: string; kind: 'stop' | 'restart' };

/** Never restart a test until the server accepted the stop of the old one. */
export default function useCanvasRunActions(p: Options, runId?: string | null): RunPauseActions | null {
    const { t } = useTranslation();
    const [pending, setPending] = useState<Pending | null>(null);
    const actionRef = useRef<Pending | null>(null);
    useLayoutEffect(() => () => { actionRef.current = null; }, [runId]);
    if (!runId) return null;

    const request = async (kind: Pending['kind']) => {
        if (actionRef.current || !p.onStopRun) return;
        const action = { id: runId, kind };
        actionRef.current = action;
        setPending(action);
        const accepted = await Promise.resolve().then(() => p.onStopRun?.(runId, { requireWait: kind === 'restart' })).catch(() => false);
        if (actionRef.current !== action) return;
        try {
            if (accepted !== true) {
                toast.error(t('automation_canvas.stop_failed', 'Could not confirm that the run stopped. Check its status before trying again.'));
                p.onFollowRun?.(runId);
            } else if (kind === 'restart') await p.onRestartWithAnswers?.(runId);
            else p.onFollowRun?.(runId);
        } finally {
            if (actionRef.current === action) {
                actionRef.current = null;
                setPending(null);
            }
        }
    };
    return {
        onReview: stepId => p.openNdv(stepId),
        pendingAction: pending?.id === runId ? pending.kind : null,
        onStop: p.onStopRun ? () => { void request('stop'); } : null,
        onRestart: p.onStopRun && p.onRestartWithAnswers ? () => { void request('restart'); } : null,
    };
}
